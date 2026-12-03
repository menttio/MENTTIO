import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

// Diagnostico temporal (03/12/2026): compara el Google Calendar de un profesor con sus
// reservas de Menttio. Solo admin. No modifica nada salvo con {accion} explicita:
//  - accion 'borrar' + eventIds: borra esos eventos del calendario del profesor.
// Se eliminara cuando termine la revision.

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
  if (!r.ok) throw new Error('No se pudo renovar el token de Google');
  return (await r.json()).access_token;
}

function hhmm(dt) {
  return dt ? new Date(dt).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }) : null;
}
function dia(dt) {
  return dt ? new Date(dt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }) : null;
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (user?.role !== 'admin') return Response.json({ error: 'Solo admin' }, { status: 403 });
    const db = base44.asServiceRole;

    const body = await req.json().catch(() => ({}));
    const email = body.email || user.email;
    const desde = body.desde || new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const hasta = body.hasta || new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10);

    const [prof] = await db.entities.Teacher.filter({ user_email: email });
    if (!prof?.google_calendar_tokens) return Response.json({ error: 'Profesor sin Google Calendar conectado' });
    const token = await tokenValido(prof.google_calendar_tokens);
    const auth = { Authorization: `Bearer ${token}` };

    if (body.accion === 'borrar') {
      const ids = Array.isArray(body.eventIds) ? body.eventIds : [];
      const hecho = [];
      for (const id of ids) {
        const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth });
        hecho.push({ id, status: r.status });
      }
      // Quitar la referencia en las reservas que apuntaban a esos eventos.
      const reservas = await db.entities.Booking.filter({ teacher_email: email });
      for (const b of reservas) {
        if (b.google_event_id_teacher && ids.includes(b.google_event_id_teacher)) {
          await db.entities.Booking.update(b.id, { google_event_id_teacher: null });
        }
      }
      return Response.json({ borrados: hecho });
    }

    const cal = await (await fetch('https://www.googleapis.com/calendar/v3/calendars/primary', { headers: auth })).json();

    const eventos = [];
    let pageToken = '';
    do {
      const u = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
      u.searchParams.set('timeMin', `${desde}T00:00:00Z`);
      u.searchParams.set('timeMax', `${hasta}T23:59:59Z`);
      u.searchParams.set('singleEvents', 'true');
      u.searchParams.set('orderBy', 'startTime');
      u.searchParams.set('maxResults', '250');
      if (pageToken) u.searchParams.set('pageToken', pageToken);
      const d = await (await fetch(u, { headers: auth })).json();
      if (d.error) return Response.json({ error: d.error });
      for (const e of d.items || []) {
        const ini = e.start?.dateTime || e.start?.date;
        const fin = e.end?.dateTime || e.end?.date;
        const m = /ID reserva:\s*([a-f0-9]+)/.exec(e.description || '');
        eventos.push({
          id: e.id,
          recurringEventId: e.recurringEventId || null,
          titulo: e.summary || '',
          dia: e.start?.dateTime ? dia(ini) : ini,
          inicio: e.start?.dateTime ? hhmm(ini) : 'todo el día',
          fin: e.end?.dateTime ? hhmm(fin) : null,
          marcaReserva: m ? m[1] : null,
          creador: e.creator?.email || null,
        });
      }
      pageToken = d.nextPageToken || '';
    } while (pageToken);

    const reservas = (await db.entities.Booking.filter({ teacher_email: email, status: 'scheduled' }))
      .filter((b) => b.date >= desde && b.date <= hasta)
      .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`))
      .map((b) => ({
        id: b.id, dia: b.date, inicio: b.start_time, fin: b.end_time, alumno: b.student_name,
        asignatura: b.subject_name, evento: b.google_event_id_teacher || null,
        eventoExiste: Boolean(b.google_event_id_teacher && eventos.some((e) => e.id === b.google_event_id_teacher)),
      }));

    return Response.json({ calendario: cal.id || cal.summary, desde, hasta, reservas, eventos });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
});
