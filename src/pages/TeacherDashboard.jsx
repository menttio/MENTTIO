import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createPageUrl } from '../utils';
import { base44 } from '@/api/base44Client';
import { accionReserva } from '@/lib/reservas';
import InteractiveTour from '../components/teacher/InteractiveTour';
import SetupChecklist from '../components/teacher/SetupChecklist';
import { 
  Calendar, 
  Users, 
  Clock, 
  ChevronRight,
  BookOpen,
  Euro,
  Star,
  Repeat,
  Video,
  AlertCircle,
  CheckCircle2,
  XCircle,
  CreditCard,
  Loader2
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { format, parseISO, isAfter, startOfDay, startOfMonth, endOfMonth, isWithinInterval } from 'date-fns';
import { es } from 'date-fns/locale';
import { motion } from 'framer-motion';
import BookingCard from '../components/booking/BookingCard';
import ManageSubjectsCard from '../components/teacher/ManageSubjectsCard';
import CreateRecurringBookingDialog from '../components/teacher/CreateRecurringBookingDialog';


export default function TeacherDashboard() {
  const [teacher, setTeacher] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showTour, setShowTour] = useState(false);
  const [showRecurringDialog, setShowRecurringDialog] = useState(false);
  // Pagos que un alumno dice haber hecho (Bizum) y que el profesor tiene que confirmar.
  const [pagosPorConfirmar, setPagosPorConfirmar] = useState([]);
  const [showPagos, setShowPagos] = useState(false);
  const [respondiendoPago, setRespondiendoPago] = useState(null);
  const [errorPago, setErrorPago] = useState('');
  const [, setTick] = useState(0);
  const navigate = useNavigate();

  const loadData = async () => {
    try {
      const user = await base44.auth.me();

      const teachers = await base44.entities.Teacher.filter({ user_email: user.email });
      if (teachers.length > 0) {
        const teacherData = teachers[0];
        setTeacher(teacherData);
        
        // Una sola bienvenida. Antes saltaban dos a la vez: este recorrido y un carrusel
        // genérico de cuatro diapositivas, superpuestos, nada más entrar por primera vez.
        if (!teacherData.tour_completed) {
          setShowTour(true);
        }

        // Only fetch scheduled (for upcoming) + this month completed (for earnings stats)
        const today = new Date().toISOString().split('T')[0];
        const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0];
        const [scheduledBookings, completedBookings, enVerificacion] = await Promise.all([
          base44.entities.Booking.filter({ teacher_email: user.email, status: 'scheduled' }, 'date', 50),
          base44.entities.Booking.filter({ teacher_email: user.email, status: 'completed' }, '-date', 200),
          base44.entities.Booking.filter({ teacher_email: user.email, payment_status: 'pending_confirmation' }, '-date', 50)
        ]);
        setBookings([...scheduledBookings, ...completedBookings]);

        // El aviso se abre solo cuando hay alguna solicitud que todavía no se ha enseñado en
        // esta sesión: así no salta cada vez que se vuelve a Inicio, pero una nueva sí avisa.
        const porConfirmar = enVerificacion.filter(b => b.status !== 'cancelled');
        setPagosPorConfirmar(porConfirmar);
        let vistos = [];
        try {
          vistos = JSON.parse(sessionStorage.getItem('menttio_pagos_por_confirmar_vistos') || '[]');
        } catch { vistos = []; }
        if (porConfirmar.some(b => !vistos.includes(b.id))) {
          setShowPagos(true);
          sessionStorage.setItem('menttio_pagos_por_confirmar_vistos', JSON.stringify(porConfirmar.map(b => b.id)));
        }
      }
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // La pantalla se repinta cada medio minuto (para que la clase con enlace desaparezca al
    // terminar) y recarga los datos cada dos, por si el enlace se crea con Inicio abierto.
    const repintar = setInterval(() => setTick(t => t + 1), 30000);
    const recargar = setInterval(() => {
      if (document.visibilityState === 'visible') loadData();
    }, 120000);
    return () => {
      clearInterval(repintar);
      clearInterval(recargar);
    };
  }, []);

  const responderPago = async (booking, estado) => {
    setErrorPago('');
    setRespondiendoPago(booking.id);
    try {
      await accionReserva('pago', { booking_id: booking.id, estado });
      const restantes = pagosPorConfirmar.filter(b => b.id !== booking.id);
      setPagosPorConfirmar(restantes);
      if (restantes.length === 0) setShowPagos(false);
      loadData();
    } catch (e) {
      setErrorPago(e.message);
    } finally {
      setRespondiendoPago(null);
    }
  };

  const now = new Date();
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  const inicioDe = (b) => new Date(`${b.date}T${b.start_time || '00:00'}`);
  const finDe = (b) => new Date(`${b.date}T${b.end_time || b.start_time || '23:59'}`);

  // Clases con el enlace de la videollamada ya creado (queda poco o están en curso). Van lo
  // primero de Inicio y se quitan solas cuando la clase termina.
  const clasesConEnlace = bookings
    .filter(b => b.status === 'scheduled' && b.meet_link && isAfter(finDe(b), now))
    .sort((a, b) => inicioDe(a) - inicioDe(b));
  const hayClaseEnCurso = clasesConEnlace.some(b => !isAfter(inicioDe(b), now));
  const idsConEnlace = new Set(clasesConEnlace.map(b => b.id));

  // Una clase sigue siendo "próxima" hasta que termina, incluidas las de hoy.
  const upcomingBookings = bookings
    .filter(b => b.status === 'scheduled' && isAfter(finDe(b), now) && !idsConEnlace.has(b.id))
    .sort((a, b) => inicioDe(a) - inicioDe(b))
    .slice(0, 5);

  const thisMonthBookings = bookings.filter(b => {
    const bookingDate = parseISO(b.date);
    return isWithinInterval(bookingDate, { start: monthStart, end: monthEnd });
  });

  const isCommission = teacher?.subscription_plan === 'commission';
  const commissionPct = teacher?.commission_percentage ?? 10;

  const calcPayout = (price) => isCommission ? (price || 0) * (1 - commissionPct / 100) : (price || 0);

  const thisMonthEarnings = thisMonthBookings
    .filter(b => b.status !== 'cancelled')
    .reduce((sum, b) => sum + calcPayout(b.price), 0);

  const totalClasses = bookings.filter(b => b.status !== 'cancelled').length;
  const scheduledClasses = bookings.filter(b => b.status === 'scheduled').length;
  const studentsSet = new Set();
  bookings.forEach(b => {
    if (b.student_id) studentsSet.add(b.student_id);
    b.enrolled_students?.forEach(s => { if (s.student_id) studentsSet.add(s.student_id); });
  });
  const studentsCount = studentsSet.size;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="animate-pulse flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-[#41f2c0]" />
          <p className="text-[#404040]">Cargando...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Fase 3 (10/11/2026, decision del titular): sin aviso que bloquee al entrar. Configurar los
          cobros ya aparece como paso OBLIGATORIO en la lista de primeros pasos del panel. */}

      {/* El recorrido se importaba y se activaba su estado, pero no se dibujaba en ningún
          sitio: nunca llegó a verlo nadie. El único que aparecía era un carrusel genérico que
          guardaba en localStorage que ya se había visto, asi que al segundo registro desde el
          mismo navegador tampoco salia. */}
      {showTour && teacher && (
        <InteractiveTour
          teacherId={teacher.id}
          teacherName={teacher.full_name}
          onComplete={() => setShowTour(false)}
        />
      )}

        <div className="max-w-6xl mx-auto">
          {/* Welcome Section */}
          <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-8"
      >
        <h1 className="text-lg sm:text-3xl font-bold text-[#404040]">
          ¡Hola, {teacher?.full_name?.split(' ')[0] || 'Profesor'}! 👋
        </h1>
        <p className="text-gray-500 mt-2 text-sm">
          {format(now, "EEEE, d 'de' MMMM", { locale: es })} · {scheduledClasses} {scheduledClasses === 1 ? 'clase programada' : 'clases programadas'}
        </p>
      </motion.div>

      {/* Clase con la videollamada lista: lo primero que ve el profesor. */}
      {clasesConEnlace.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 rounded-2xl border-2 border-[#41f2c0] bg-[#41f2c0]/10 p-4 sm:p-5"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-[#41f2c0] flex items-center justify-center flex-shrink-0">
              <Video className="text-[#404040]" size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-xl font-semibold text-[#404040]">
                {hayClaseEnCurso ? 'Tienes una clase en curso' : 'Tu clase está a punto de empezar'}
              </h2>
              <p className="text-sm text-gray-500">El enlace de la videollamada ya está listo.</p>
            </div>
          </div>
          <div className="space-y-4">
            {clasesConEnlace.map((booking) => (
              <BookingCard
                key={booking.id}
                booking={booking}
                userRole="teacher"
                onRefresh={loadData}
              />
            ))}
          </div>
        </motion.div>
      )}

      {/* Pagos por confirmar: queda a la vista aunque se haya cerrado el aviso. */}
      {pagosPorConfirmar.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3"
        >
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <AlertCircle className="text-blue-500 flex-shrink-0 mt-0.5" size={20} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-blue-800">
                {pagosPorConfirmar.length === 1
                  ? 'Tienes 1 pago por confirmar'
                  : `Tienes ${pagosPorConfirmar.length} pagos por confirmar`}
              </p>
              <p className="text-xs text-blue-600">
                {pagosPorConfirmar.length === 1
                  ? `${pagosPorConfirmar[0].student_name} dice haber pagado por Bizum.`
                  : 'Varios alumnos dicen haber pagado por Bizum.'}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => { setErrorPago(''); setShowPagos(true); }}
            className="bg-[#41f2c0] hover:bg-[#35d4a7] text-[#404040] w-full sm:w-auto"
          >
            Revisar
          </Button>
        </motion.div>
      )}

      {/* Lo que le falta para dar su primera clase. Se quita sola al completarse, y va antes
          que las estadísticas porque el primer día esas son cuatro ceros. */}
      <SetupChecklist teacher={teacher} />

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
        >
          <Card className="bg-gradient-to-br from-[#41f2c0] to-[#35d4a7] text-[#404040] stats-earnings">
            <CardContent className="p-5">
              <div className="flex items-center justify-between mb-2">
                <Euro size={24} />
              </div>
              <p className="text-3xl font-bold">{thisMonthEarnings.toFixed(0)}€</p>
              <p className="text-sm opacity-80">Ingresos este mes</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
        >
          <Card className="stats-students bg-gray-50">
            <CardContent className="p-5">
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-lg bg-[#41f2c0]/15 flex items-center justify-center">
                  <Users className="text-[#0d7a5f]" size={18} />
                </div>
              </div>
              <p className="text-3xl font-bold text-[#404040]">{studentsCount}</p>
              <p className="text-sm text-gray-500">Alumnos</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
        >
          <Card className="stats-classes bg-gray-50">
            <CardContent className="p-5">
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-lg bg-[#41f2c0]/15 flex items-center justify-center">
                  <BookOpen className="text-[#0d7a5f]" size={18} />
                </div>
              </div>
              <p className="text-3xl font-bold text-[#404040]">{totalClasses}</p>
              <p className="text-sm text-gray-500">Total clases</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
        >
          <Link to={createPageUrl('ReviewsHistory')}>
            <Card className="stats-rating bg-gray-50 hover:shadow-lg transition-all cursor-pointer border-2 border-transparent hover:border-yellow-400">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-2">
                  <div className="w-9 h-9 rounded-lg bg-yellow-50 flex items-center justify-center">
                    <Star className="text-yellow-400 fill-yellow-400" size={18} />
                  </div>
                </div>
                <p className="text-3xl font-bold text-[#404040]">{teacher?.rating?.toFixed(1) || '5.0'}</p>
                <p className="text-sm text-gray-500">Valoración</p>
              </CardContent>
            </Card>
          </Link>
        </motion.div>
      </div>

      {/* Subjects Management */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.5 }}
        className="mb-8"
      >
        <div className="subjects-card">
          <ManageSubjectsCard teacher={teacher} onUpdate={loadData} />
        </div>
      </motion.div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6 }}
        >
          <Link to={createPageUrl('TeacherCalendar')} className="action-calendar">
            <Card className="hover:shadow-lg transition-all cursor-pointer border-2 border-transparent hover:border-[#1fa37e] group h-full">
              <CardContent className="p-6">
                <div className="w-12 h-12 rounded-xl bg-[#41f2c0] flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                  <Calendar className="text-[#404040]" size={24} />
                </div>
                <h3 className="font-semibold text-[#404040]">Mi Calendario</h3>
                <p className="text-sm text-gray-500 mt-1">Ver todas tus clases programadas</p>
              </CardContent>
            </Card>
          </Link>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7 }}
        >
          <Link to={createPageUrl('ManageAvailability')} className="action-availability">
            <Card className="hover:shadow-lg transition-all cursor-pointer border-2 border-transparent hover:border-[#1fa37e] group h-full">
              <CardContent className="p-6">
                <div className="w-12 h-12 rounded-xl bg-[#404040] flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                  <Clock className="text-white" size={24} />
                </div>
                <h3 className="font-semibold text-[#404040]">Disponibilidad</h3>
                <p className="text-sm text-gray-500 mt-1">Gestiona tu horario</p>
              </CardContent>
            </Card>
          </Link>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.8 }}
        >
          <Link to={createPageUrl('MyStudents')} className="action-students">
            <Card className="hover:shadow-lg transition-all cursor-pointer border-2 border-transparent hover:border-[#1fa37e] group h-full">
              <CardContent className="p-6">
                <div className="w-12 h-12 rounded-xl bg-[#41f2c0]/15 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                  <Users className="text-[#0d7a5f]" size={24} />
                </div>
                <h3 className="font-semibold text-[#404040]">Mis Alumnos</h3>
                <p className="text-sm text-gray-500 mt-1">Ver información de alumnos</p>
              </CardContent>
            </Card>
          </Link>
        </motion.div>
      </div>

      {/* Upcoming Classes */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.9 }}
        className="upcoming-classes"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-[#404040]">Próximas Clases</h2>
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              onClick={() => setShowRecurringDialog(true)}
              className="bg-[#41f2c0] hover:bg-[#35d4a7] text-[#404040] gap-1.5"
            >
              <Repeat size={15} />
              <span className="hidden sm:inline">Clases recurrentes</span>
              <span className="sm:hidden">Recurrentes</span>
            </Button>
            <Link 
              to={createPageUrl('TeacherCalendar')}
              className="text-[#0d7a5f] hover:text-[#0d7a5f] flex items-center gap-1 text-sm font-medium"
            >
              Ver calendario <ChevronRight size={16} />
            </Link>
          </div>
        </div>

        {upcomingBookings.length > 0 ? (
          <div className="space-y-4">
            {upcomingBookings.map((booking) => (
              <BookingCard 
                key={booking.id}
                booking={booking}
                userRole="teacher"
                onRefresh={loadData}
              />
            ))}
          </div>
        ) : (
          <Card className="bg-gray-50 border-dashed">
            <CardContent className="p-8 text-center">
              <Calendar className="mx-auto text-gray-300 mb-4" size={48} />
              <h3 className="font-medium text-[#404040] mb-2">No tienes clases programadas</h3>
              <p className="text-gray-500 text-sm">Cuando los alumnos reserven, aparecerán aquí</p>
            </CardContent>
          </Card>
        )}
      </motion.div>
    </div>
      {/* Aviso de pagos por confirmar, con el mismo formato que el recordatorio de pago del alumno. */}
      <Dialog open={showPagos && pagosPorConfirmar.length > 0} onOpenChange={setShowPagos}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3 mb-2">
              <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                <AlertCircle className="text-blue-500" size={24} />
              </div>
              <DialogTitle className="text-xl">Pagos por confirmar</DialogTitle>
            </div>
            <DialogDescription>
              {pagosPorConfirmar.length === 1
                ? 'Un alumno dice haber pagado una clase por Bizum. Confirma si lo has recibido.'
                : 'Estos alumnos dicen haber pagado sus clases por Bizum. Confirma si lo has recibido.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 max-h-72 overflow-y-auto py-2">
            {pagosPorConfirmar.map((booking) => (
              <div
                key={booking.id}
                className="p-3 bg-blue-50 border border-blue-200 rounded-lg"
              >
                <div className="flex items-center justify-between">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-[#404040] truncate">{booking.student_name}</p>
                    <p className="text-sm text-gray-500 truncate">{booking.subject_name}</p>
                    <p className="text-xs text-gray-400">
                      {format(parseISO(booking.date), "d 'de' MMM", { locale: es })} · {booking.start_time}
                    </p>
                  </div>
                  <div className="text-right ml-3">
                    <p className="font-bold text-blue-700">{booking.price}€</p>
                  </div>
                </div>
                <div className="flex gap-2 mt-3">
                  <Button
                    size="sm"
                    disabled={respondiendoPago === booking.id}
                    onClick={() => responderPago(booking, 'paid')}
                    className="flex-1 bg-green-500 hover:bg-green-600 text-white"
                  >
                    {respondiendoPago === booking.id
                      ? <Loader2 size={14} className="mr-1 animate-spin" />
                      : <CheckCircle2 size={14} className="mr-1" />}
                    Sí, recibido
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={respondiendoPago === booking.id}
                    onClick={() => responderPago(booking, 'pending')}
                    className="flex-1 border-red-300 text-red-500 hover:bg-red-50"
                  >
                    <XCircle size={14} className="mr-1" />
                    No lo recibí
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {errorPago && <p className="text-sm text-red-500">{errorPago}</p>}

          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={() => setShowPagos(false)}
              className="w-full sm:w-auto"
            >
              Cerrar
            </Button>
            <Button
              onClick={() => {
                setShowPagos(false);
                navigate(createPageUrl('TeacherClassHistory') + '?tab=unpaid');
              }}
              className="w-full sm:w-auto bg-[#41f2c0] hover:bg-[#35d4a7] text-[#404040]"
            >
              <CreditCard size={16} className="mr-2" />
              Ver mis clases
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {teacher && (
        <CreateRecurringBookingDialog
          open={showRecurringDialog}
          onOpenChange={setShowRecurringDialog}
          teacher={teacher}
          onSuccess={loadData}
        />
      )}
    </>
  );
}