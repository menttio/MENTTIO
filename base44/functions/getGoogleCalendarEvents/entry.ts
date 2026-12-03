import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();

    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { startDate, endDate, userType, userEmail } = await req.json();

    // Get user's Google Calendar tokens
    const entity = userType === 'teacher' ? 'Teacher' : 'Student';
    const targetEmail = userEmail || user.email; // Use provided email or fallback to current user

    // SEGURIDAD (09/11/2026): antes cualquiera con sesion leia el calendario COMPLETO de
    // cualquier profesor o alumno (titulos incluidos). Ahora:
    //  - el propio calendario (o un admin): completo, como antes;
    //  - el de otro: solo si es de un PROFESOR (el alumno necesita ver cuando esta ocupado para
    //    reservar) y solo los huecos ocupados, sin titulos ni ids;
    //  - el calendario de un alumno, nunca a terceros.
    const esPropio = String(targetEmail || '').toLowerCase() === String(user.email || '').toLowerCase();
    const esAdmin = user.role === 'admin';
    if (!esPropio && !esAdmin && entity !== 'Teacher') {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    const soloOcupado = !esPropio && !esAdmin;
    const users = await base44.asServiceRole.entities[entity].filter({ user_email: targetEmail });
    
    if (users.length === 0 || !users[0].google_calendar_tokens) {
      return Response.json({ events: [] });
    }

    let tokens = users[0].google_calendar_tokens;
    let accessToken = tokens.access_token;

    // Always refresh token to ensure it's valid
    if (tokens.refresh_token) {
      const refreshResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: Deno.env.get('GOOGLE_OAUTH_CLIENT_ID'),
          client_secret: Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET'),
          refresh_token: tokens.refresh_token,
          grant_type: 'refresh_token'
        })
      });

      if (refreshResponse.ok) {
        const newTokens = await refreshResponse.json();
        accessToken = newTokens.access_token;

        // Update tokens in database
        tokens = {
          ...tokens,
          access_token: newTokens.access_token,
          expiry_date: Date.now() + (newTokens.expires_in * 1000)
        };

        await base44.asServiceRole.entities[entity].update(users[0].id, {
          google_calendar_tokens: tokens
        });
      } else {
        const error = await refreshResponse.text();
        console.error(`Failed to refresh Google Calendar token for ${targetEmail}:`, error);
        return Response.json({ events: [] });
      }
    }

    // Fetch events from Google Calendar
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
    url.searchParams.append('timeMin', `${startDate}T00:00:00Z`);
    url.searchParams.append('timeMax', `${endDate}T23:59:59Z`);
    url.searchParams.append('singleEvents', 'true');
    url.searchParams.append('orderBy', 'startTime');

    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${accessToken}`
      }
    });

    if (!response.ok) {
      const error = await response.text();
      // Auth errors (revoked token, expired session) → return empty gracefully
      if (response.status === 401 || response.status === 403) {
        console.error(`Google Calendar auth error for ${targetEmail}:`, error);
        return Response.json({ events: [] });
      }
      throw new Error(`Google Calendar API error: ${error}`);
    }

    const data = await response.json();

    // Transform events to our format
    // 03/12/2026: se quitan los eventos que creo la propia app al copiar una clase al calendario
    // (syncGoogleCalendar / syncCalendarPending los marcan con "ID reserva: ..." en la
    // descripcion). La clase ya sale como reserva de Menttio; sin esto aparecia dos veces en el
    // calendario de la app. Aqui solo quedan los eventos creados fuera de Menttio. Para la
    // disponibilidad no cambia nada: ese hueco ya lo ocupa la propia reserva.
    const deFuera = (data.items || []).filter((event) => !/ID reserva:/.test(event.description || ''));

    const events = deFuera.map((event, idx) => {
      const start = event.start.dateTime || event.start.date;
      const end = event.end.dateTime || event.end.date;
      
      return {
        id: soloOcupado ? `ocupado-${idx}` : event.id,
        summary: soloOcupado ? 'Ocupado' : event.summary,
        start: start,
        end: end,
        date: start.split('T')[0],
        startTime: start.split('T')[1]?.substring(0, 5),
        endTime: end.split('T')[1]?.substring(0, 5)
      };
    });

    return Response.json({ events });

  } catch (error) {
    console.error('Error fetching Google Calendar events:', error);
    return Response.json({ 
      error: error.message 
    }, { status: 500 });
  }
});