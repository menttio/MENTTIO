import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

// Copia a Google Calendar las clases futuras que aun no tienen evento (03/12/2026).
//
// Por que existe: una clase solo se copiaba al calendario en el momento de crearla o de
// cambiarle la hora. Si esa copia fallaba (p. ej. una serie de 25 clases creada de golpe), o
// el calendario no estaba conectado en ese momento, la clase se quedaba sin evento para
// siempre: reconectar no la recuperaba y la sincronizacion horaria (syncAllBookings) llevaba
// desactivada desde marzo, y ademas llamaba a syncGoogleCalendar, que exige usuario con sesion.
// Esta funcion hace la llamada a Google ella misma, sin depender de otra funcion.
//
// Quien la puede lanzar:
//  - un usuario con sesion: solo sus propias clases (se llama al conectar Google Calendar);
//  - la tarea programada (secreto CRON_SECRET) o un admin: todos los usuarios conectados.

const MAX_POR_EJECUCION = 80;

function hoyMadrid() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
}

async function tokenValido(tokens) {
  if (!tokens?.refresh_token) return tokens?.access_token;
  if (tokens.expiry_date && Date.now() < tokens.expiry_date - 60000) return tokens.access_token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '',
      client_secret: Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '',
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!r.ok) {
    console.error('[syncCalendarPending] No se pudo renovar el token:', (await r.text()).slice(0, 200));
    return tokens.access_token;
  }
  return (await r.json()).access_token;
}

function evento(booking, tipo) {
  const grupo = booking.class_type === 'group';
  const titulo = grupo
    ? `Clase grupal de ${booking.subject_name}`
    : tipo === 'teacher'
      ? `Clase de ${booking.subject_name} con ${booking.student_name}`
      : `Clase de ${booking.subject_name} con ${booking.teacher_name}`;
  let descripcion = grupo
    ? `Clase grupal de ${booking.subject_name} (${booking.enrolled_students?.length || 1} alumno(s))\n\nID reserva: ${booking.id}`
    : tipo === 'teacher'
      ? `Clase con ${booking.student_name}\n\nID reserva: ${booking.id}`
      : `Clase con ${booking.teacher_name}\n\nID reserva: ${booking.id}`;
  if (booking.meet_link) descripcion += `\n\nGoogle Meet: ${booking.meet_link}`;
  return {
    summary: titulo,
    description: descripcion,
    start: { dateTime: `${booking.date}T${booking.start_time}:00`, timeZone: 'Europe/Madrid' },
    end: { dateTime: `${booking.date}T${booking.end_time}:00`, timeZone: 'Europe/Madrid' },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 30 },
        { method: 'email', minutes: 1440 },
      ],
    },
  };
}

// Copia las clases pendientes de un perfil (profesor o alumno). Devuelve cuantas ha copiado.
async function copiarPendientes(db, perfil, tipo, salida, restantes) {
  if (!perfil.google_calendar_connected || !perfil.google_calendar_tokens) return 0;
  const campoEmail = tipo === 'teacher' ? 'teacher_email' : 'student_email';
  const campoEvento = `google_event_id_${tipo}`;
  const hoy = hoyMadrid();

  const reservas = await db.entities.Booking.filter({ [campoEmail]: perfil.user_email, status: 'scheduled' });
  const pendientes = reservas
    .filter((b) => b.date >= hoy && !b[campoEvento] && b.start_time && b.end_time)
    .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`))
    .slice(0, restantes);
  if (pendientes.length === 0) return 0;

  const token = await tokenValido(perfil.google_calendar_tokens);
  let copiadas = 0;
  for (const b of pendientes) {
    try {
      const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(evento(b, tipo)),
      });
      if (!r.ok) {
        const txt = (await r.text()).slice(0, 200);
        salida.errores.push(`${tipo} ${perfil.user_email} ${b.date} ${b.start_time}: Google ${r.status} ${txt}`);
        // Token revocado o sin permiso: no tiene sentido seguir con este usuario.
        if (r.status === 401 || r.status === 403) break;
        continue;
      }
      const creado = await r.json();
      await db.entities.Booking.update(b.id, { [campoEvento]: creado.id });
      copiadas++;
    } catch (e) {
      salida.errores.push(`${tipo} ${perfil.user_email} ${b.id}: ${e.message}`);
    }
  }
  return copiadas;
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const db = base44.asServiceRole;

    const cronSecret = Deno.env.get('CRON_SECRET');
    const esCron = Boolean(cronSecret) && req.headers.get('x-cron-secret') === cronSecret;
    const user = esCron ? null : await base44.auth.me().catch(() => null);
    if (!esCron && !user) {
      return Response.json({ error: 'Tienes que iniciar sesión' }, { status: 401 });
    }

    const salida: { copiadas: number; errores: string[]; pendientes_para_la_siguiente?: boolean } = { copiadas: 0, errores: [] };
    let restantes = MAX_POR_EJECUCION;

    let perfiles = [];
    if (esCron || user.role === 'admin') {
      // La tarea programada (o un admin) recorre a todos los conectados. Un admin que tambien
      // es profesor entra aqui y se incluye a si mismo.
      const [profes, alumnos] = await Promise.all([
        db.entities.Teacher.filter({ google_calendar_connected: true }),
        db.entities.Student.filter({ google_calendar_connected: true }),
      ]);
      perfiles = [...profes.map((p) => [p, 'teacher']), ...alumnos.map((p) => [p, 'student'])];
    } else {
      const [profes, alumnos] = await Promise.all([
        db.entities.Teacher.filter({ user_email: user.email }),
        db.entities.Student.filter({ user_email: user.email }),
      ]);
      perfiles = [...profes.map((p) => [p, 'teacher']), ...alumnos.map((p) => [p, 'student'])];
    }

    for (const [perfil, tipo] of perfiles) {
      if (restantes <= 0) break;
      const n = await copiarPendientes(db, perfil, tipo, salida, restantes);
      salida.copiadas += n;
      restantes -= n;
    }

    salida.pendientes_para_la_siguiente = restantes <= 0;
    console.log('[syncCalendarPending]', JSON.stringify({ ...salida, errores: salida.errores.length }));
    return Response.json({ success: true, ...salida });
  } catch (error) {
    console.error('[syncCalendarPending]', error);
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
});
