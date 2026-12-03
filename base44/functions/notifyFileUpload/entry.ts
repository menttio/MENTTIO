import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

// Avisa al worker cuando un alumno sube archivos a una clase: el worker los guarda en la carpeta
// de Drive del profesor y le manda el correo "Nuevos documentos del alumno".
//
// SEGURIDAD (03/12/2026): antes el aviso se montaba con lo que mandara el navegador (correo del
// profesor, nombres y enlaces). Cualquiera con sesion podia hacer que Menttio enviara correos a
// cualquier direccion o metiera archivos ajenos en el Drive de un profesor. Ahora todo sale de
// la reserva guardada, quien llama tiene que ser alumno de esa clase y solo se avisan los
// archivos que ese alumno tiene subidos en ella.
const lower = (s: unknown) => String(s ?? '').trim().toLowerCase();
const lista = (x: unknown): any[] => (Array.isArray(x) ? x : []);

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Tienes que iniciar sesión' }, { status: 401 });
    const yo = lower(user.email);

    const { bookingData } = await req.json().catch(() => ({}));
    const bookingId = String(bookingData?.booking_id || '');
    if (!bookingId) return Response.json({ error: 'booking_id es requerido' }, { status: 400 });

    const b = await base44.asServiceRole.entities.Booking.get(bookingId).catch(() => null);
    if (!b) return Response.json({ error: 'Clase no encontrada' }, { status: 404 });

    // Quien sube: el alumno de la clase o uno de los apuntados si es de grupo.
    const plaza = lower(b.student_email) === yo
      ? { student_name: b.student_name, student_id: b.student_id, student_email: b.student_email }
      : lista(b.enrolled_students).find((s) => lower(s?.student_email) === yo);
    if (!plaza) return Response.json({ error: 'Forbidden' }, { status: 403 });

    // Solo archivos de esta clase subidos por el, y de los pedidos (los de esta subida).
    const pedidos = new Set(lista(bookingData?.uploaded_files).map((u) => String(u)));
    const files = lista(b.files)
      .filter((f) => lower(f?.uploaded_by) === yo && /^https:\/\//.test(String(f?.url || '')))
      .filter((f) => pedidos.size === 0 || pedidos.has(String(f.url)))
      .slice(-20)
      .map((f) => ({ url: String(f.url), name: String(f.name || '') }));
    if (files.length === 0) return Response.json({ error: 'No hay archivos nuevos' }, { status: 400 });

    // 03/12/2026: el profesor no recibia estos correos. La direccion propia de este aviso puede
    // seguir apuntando al n8n antiguo; la de reservas nuevas si llega al worker (esos correos
    // salen). Se usa esa misma, con su clave, cambiando solo la ruta a /subir-archivos.
    let destino = '';
    try {
      const base = new URL(Deno.env.get('N8N_WEBHOOK_URL') || '');
      base.pathname = '/subir-archivos';
      destino = base.toString();
    } catch {
      destino = Deno.env.get('N8N_FILE_UPLOAD_WEBHOOK_URL') || '';
    }
    if (!destino) {
      console.error('Falta la direccion del worker');
      return Response.json({ error: 'Webhook URL not configured' }, { status: 500 });
    }
    console.log(`Aviso de archivos hacia ${new URL(destino).host}${new URL(destino).pathname}`);

    const alumno = String(plaza.student_name || '').split(' ');
    const profesor = String(b.teacher_name || '').split(' ');
    const payload = {
      student_first_name: alumno[0] || '',
      student_last_name: alumno.slice(1).join(' '),
      student_id: plaza.student_id,
      student_email: plaza.student_email,
      teacher_first_name: profesor[0] || '',
      teacher_last_name: profesor.slice(1).join(' '),
      teacher_id: b.teacher_id,
      teacher_email: b.teacher_email,
      booking_id: b.id,
      status: b.status,
      subject_name: b.subject_name,
      date: b.date,
      files,
    };

    const res = await fetch(destino, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const texto = await res.text();
      console.error(`El worker rechazó el aviso de archivos (${res.status}):`, texto.slice(0, 300));
      return Response.json({ error: 'Failed to notify', status: res.status }, { status: 500 });
    }
    console.log(`Aviso de ${files.length} archivo(s) enviado para la clase ${b.id}`);
    return Response.json({ success: true });
  } catch (error) {
    console.error('Error en notifyFileUpload:', (error as Error).message);
    return Response.json({ error: (error as Error).message }, { status: 500 });
  }
});
