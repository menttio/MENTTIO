import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { accionReserva } from '@/lib/reservas';
import { 
  Calendar, 
  Search,
  Loader2,
  User,
  Plus,
  Repeat,
  Trash2,
  CheckSquare,
  Square,
  X
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { parseISO, isBefore, startOfDay, format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, subMonths, addDays } from 'date-fns';
import { useIsMobile } from '@/hooks/use-mobile';
import { es } from 'date-fns/locale';
import { motion } from 'framer-motion';
import BookingCard from '../components/booking/BookingCard';
import EditBookingDialog from '../components/booking/EditBookingDialog';
import CreateBookingDialog from '../components/teacher/CreateBookingDialog';
import CreateRecurringBookingDialog from '../components/teacher/CreateRecurringBookingDialog';
import ProgressNoteCard from '../components/teacher/ProgressNoteCard';

export default function TeacherClassHistory() {
  const [bookings, setBookings] = useState([]);
  const [teacher, setTeacher] = useState(null);
  const [loading, setLoading] = useState(true);
  // Se puede llegar con la pestaña ya elegida (?tab=unpaid), por ejemplo desde el aviso de
  // pagos por confirmar de Inicio.
  const [filter, setFilter] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return ['all', 'upcoming', 'completed', 'paid', 'unpaid'].includes(tab) ? tab : 'all';
  });
  const isMobile = useIsMobile();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState('all');
  // "Todas" va del futuro al pasado; el resto de pestañas, de lo más cercano a hoy a lo más lejano.
  const [sortBy, setSortBy] = useState(() => (
    new URLSearchParams(window.location.search).get('tab') && filter !== 'all' ? 'closest' : 'future_first'
  ));
  const [editingBooking, setEditingBooking] = useState(null);
  const [dateRange, setDateRange] = useState({ from: null, to: null });
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showRecurringDialog, setShowRecurringDialog] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [deleting, setDeleting] = useState(false);

  const loadBookings = async () => {
    try {
      const user = await base44.auth.me();

      const teachers = await base44.entities.Teacher.filter({ user_email: user.email });
      if (teachers.length > 0) {
        const t = teachers[0];
        setTeacher(t);

        const scheduled = await base44.entities.Booking.filter({ teacher_id: t.id, status: 'scheduled' });
        const completed = await base44.entities.Booking.filter({ teacher_id: t.id, status: 'completed' });
        setBookings([...scheduled, ...completed]);
      } else {
        setBookings([]);
      }
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBookings();
  }, []);

  const now = new Date();

  const inicioDe = (b) => new Date(`${b.date}T${b.start_time || '00:00'}`);
  const finDe = (b) => new Date(`${b.date}T${b.end_time || b.start_time || '23:59'}`);

  // Cada pestaña abre con el orden que tiene sentido en ella; después se puede cambiar.
  const cambiarPestana = (valor) => {
    setFilter(valor);
    setSortBy(valor === 'all' ? 'future_first' : 'closest');
  };

  const hoy = startOfDay(now);
  const atajosFecha = [
    { etiqueta: 'Hoy', rango: { from: hoy, to: hoy } },
    { etiqueta: 'Esta semana', rango: { from: startOfWeek(hoy, { weekStartsOn: 1 }), to: startOfDay(endOfWeek(hoy, { weekStartsOn: 1 })) } },
    { etiqueta: 'Próximos 7 días', rango: { from: hoy, to: addDays(hoy, 7) } },
    { etiqueta: 'Este mes', rango: { from: startOfMonth(hoy), to: startOfDay(endOfMonth(hoy)) } },
    { etiqueta: 'Mes pasado', rango: { from: startOfMonth(subMonths(hoy, 1)), to: startOfDay(endOfMonth(subMonths(hoy, 1))) } },
  ];

  // Get unique students for filter
  const uniqueStudents = [...new Set(bookings.map(b => b.student_name))].sort();

  const filteredBookings = bookings
    .filter(booking => {
      // Una clase cuenta como pasada cuando TERMINA, no cuando empieza: mientras está en
      // curso sigue en "Próximas".
      const isPast = booking.status === 'completed' || isBefore(finDe(booking), now);
      
      // Status filter
      if (filter === 'upcoming') {
        return booking.status === 'scheduled' && !isPast;
      }
      if (filter === 'completed') {
        return isPast;
      }
      if (filter === 'unpaid') {
        return (booking.payment_status === 'pending' || booking.payment_status === 'pending_confirmation') && booking.status !== 'cancelled' && (booking.status === 'completed' || isPast);
      }
      if (filter === 'paid') {
        return booking.payment_status === 'paid';
      }
      return true;
    })
    .filter(booking => {
      // Student filter
      if (selectedStudent !== 'all') {
        return booking.student_name === selectedStudent;
      }
      return true;
    })
    .filter(booking => {
      // Search filter
      if (!searchQuery) return true;
      const query = searchQuery.toLowerCase();
      return (
        booking.subject_name?.toLowerCase().includes(query) ||
        booking.student_name?.toLowerCase().includes(query)
      );
    })
    .filter(booking => {
      // Date range filter
      if (!dateRange.from && !dateRange.to) return true;
      const bookingDate = parseISO(booking.date);
      
      if (dateRange.from && dateRange.to) {
        return bookingDate >= startOfDay(dateRange.from) && bookingDate <= startOfDay(dateRange.to);
      }
      if (dateRange.from) {
        return bookingDate >= startOfDay(dateRange.from);
      }
      if (dateRange.to) {
        return bookingDate <= startOfDay(dateRange.to);
      }
      return true;
    })
    .sort((a, b) => {
      // Sort
      const tA = inicioDe(a).getTime();
      const tB = inicioDe(b).getTime();
      const ahora = now.getTime();
      if (sortBy === 'future_first') return tB - tA;
      if (sortBy === 'past_first') return tA - tB;
      if (sortBy === 'closest') return Math.abs(tA - ahora) - Math.abs(tB - ahora);
      if (sortBy === 'farthest') return Math.abs(tB - ahora) - Math.abs(tA - ahora);
      return 0;
    });

  const toggleSelection = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredBookings.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredBookings.map(b => b.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedIds.size) return;
    const toDelete = bookings.filter(b => selectedIds.has(b.id));
    if (!window.confirm(`¿Eliminar ${toDelete.length} clase${toDelete.length > 1 ? 's' : ''}? Esta acción no se puede deshacer.`)) return;

    setDeleting(true);
    const noBorradas = [];
    try {
      // Phase 1: delete Calendar events + bookings in parallel (no delay needed)
      await Promise.all(toDelete.map(async (booking) => {
        if (teacher?.google_calendar_connected && booking.google_event_id_teacher) {
          try {
            await base44.functions.invoke('deleteGoogleCalendarEvent', {
              userType: 'teacher',
              userEmail: booking.teacher_email,
              eventId: booking.google_event_id_teacher
            });
          } catch (e) {
            console.error('Error eliminando evento de Google Calendar:', booking.id, e);
          }
        }
        // Lote E2: lo borra el servidor. Las clases cobradas con tarjeta no se borran (son el
        // registro del cobro): se avisa al final.
        try {
          await accionReserva('borrar', { booking_id: booking.id });
        } catch (e) {
          noBorradas.push(e.message);
        }
      }));
      if (noBorradas.length) alert(`${noBorradas.length} clase(s) no se han borrado: ${noBorradas[0]}`);

      setSelectedIds(new Set());
      setSelectionMode(false);
      await loadBookings();
    } finally {
      setDeleting(false);
    }

    // Phase 2: notify n8n sequentially with delay so webhook entries don't overlap in the sheet
    (async () => {
      for (let i = 0; i < toDelete.length; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, 2000));
        const booking = toDelete[i];
        try {
          await base44.functions.invoke('notifyN8N', {
            bookingData: {
              booking_id: booking.id,
              student_id: booking.student_id,
              student_name: booking.student_name,
              student_email: booking.student_email,
              student_phone: booking.student_phone || '',
              teacher_name: booking.teacher_name,
              teacher_email: booking.teacher_email,
              teacher_phone: booking.teacher_phone || '',
              subject_name: booking.subject_name,
              price: booking.price,
              date: booking.date,
              start_time: booking.start_time,
              status: 'cancelled'
            }
          });
        } catch (e) {
          console.error('Error notifying n8n for deleted booking:', booking.id, e);
        }
      }
    })();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="animate-spin text-[#0d7a5f]" size={40} />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-lg sm:text-3xl font-bold text-[#404040]">Historial de Clases</h1>
          <p className="text-gray-500 mt-2 text-sm">Todas tus clases con filtros avanzados.</p>
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          {selectionMode ? (
            <>
              <Button variant="outline" size="sm" onClick={toggleSelectAll}>
                {selectedIds.size === filteredBookings.length ? <CheckSquare size={16} className="mr-1" /> : <Square size={16} className="mr-1" />}
                {selectedIds.size === filteredBookings.length ? 'Deseleccionar todo' : 'Seleccionar todo'}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={selectedIds.size === 0 || deleting}
                onClick={handleBulkDelete}
              >
                {deleting ? <Loader2 size={16} className="animate-spin mr-1" /> : <Trash2 size={16} className="mr-1" />}
                Eliminar ({selectedIds.size})
              </Button>
              <Button variant="outline" size="sm" onClick={() => { setSelectionMode(false); setSelectedIds(new Set()); }}>
                <X size={16} className="mr-1" /> Cancelar
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => setSelectionMode(true)}
                className="border-gray-300 text-gray-600 hover:border-red-400 hover:text-red-500"
              >
                <CheckSquare size={16} className="mr-2" />
                Seleccionar
              </Button>
              <Button
                variant="outline"
                onClick={() => setShowRecurringDialog(true)}
                className="border-[#1fa37e] text-[#0d7a5f] hover:bg-[#41f2c0] hover:text-[#404040]"
              >
                <Repeat size={16} className="mr-2" />
                Recurrentes
              </Button>
              <Button
                onClick={() => setShowCreateDialog(true)}
                className="bg-[#41f2c0] hover:bg-[#35d4a7] text-[#404040]"
              >
                <Plus size={18} className="mr-2" />
                Crear Reserva
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 mb-6 space-y-4">
        <div className="flex flex-col md:flex-row gap-4">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
            <Input
              placeholder="Buscar por asignatura o alumno..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>

          {/* Student Filter */}
          <Select value={selectedStudent} onValueChange={setSelectedStudent}>
            <SelectTrigger className="w-full md:w-48">
              <div className="flex items-center gap-2">
                <User size={16} />
                <SelectValue placeholder="Todos los alumnos" />
              </div>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los alumnos</SelectItem>
              {uniqueStudents.map(student => (
                <SelectItem key={student} value={student}>{student}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Date Range */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="w-full md:w-auto">
                <Calendar size={16} className="mr-2" />
                {dateRange.from ? (
                  dateRange.to ? (
                    <>
                      {format(dateRange.from, 'dd/MM/yy')} - {format(dateRange.to, 'dd/MM/yy')}
                    </>
                  ) : (
                    format(dateRange.from, 'dd/MM/yyyy')
                  )
                ) : (
                  'Rango de fechas'
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0 max-w-[calc(100vw-1.5rem)]" align="end">
              <div className={`flex flex-wrap gap-2 p-3 border-b ${isMobile ? 'max-w-[276px]' : ''}`}>
                {atajosFecha.map(({ etiqueta, rango }) => (
                  <Button
                    key={etiqueta}
                    variant="outline"
                    size="sm"
                    onClick={() => setDateRange(rango)}
                    className="h-7 px-2.5 text-xs border-gray-200 text-[#404040] hover:border-[#1fa37e] hover:bg-[#41f2c0]/10"
                  >
                    {etiqueta}
                  </Button>
                ))}
              </div>
              <CalendarPicker
                mode="range"
                selected={dateRange}
                onSelect={(rango) => setDateRange(rango || { from: null, to: null })}
                locale={es}
                weekStartsOn={1}
                numberOfMonths={isMobile ? 1 : 2}
              />
              {(dateRange.from || dateRange.to) && (
                <div className="p-3 border-t">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDateRange({ from: null, to: null })}
                    className="w-full"
                  >
                    Limpiar fechas
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex flex-col lg:flex-row gap-4 items-start lg:items-center">
          {/* Status Tabs */}
          <Tabs value={filter} onValueChange={cambiarPestana} className="flex-1 w-full overflow-x-auto">
            <TabsList className="bg-gray-100 w-full lg:w-auto justify-start lg:justify-center">
              <TabsTrigger value="all" className="text-xs sm:text-sm whitespace-nowrap">Todas</TabsTrigger>
              <TabsTrigger value="upcoming" className="text-xs sm:text-sm whitespace-nowrap">Próximas</TabsTrigger>
              <TabsTrigger value="completed" className="text-xs sm:text-sm whitespace-nowrap">Completadas</TabsTrigger>
              <TabsTrigger value="paid" className="text-xs sm:text-sm whitespace-nowrap">Pagadas</TabsTrigger>
              <TabsTrigger value="unpaid" className="text-xs sm:text-sm whitespace-nowrap">No Pagadas</TabsTrigger>
            </TabsList>
          </Tabs>

          {/* Sort */}
          <Select value={sortBy} onValueChange={setSortBy}>
            <SelectTrigger className="w-full lg:w-72" aria-label="Ordenar por">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel className="text-xs font-medium text-gray-400">Ordenar por fecha</SelectLabel>
                <SelectItem value="future_first">De más recientes a más antiguas</SelectItem>
                <SelectItem value="past_first">De más antiguas a más recientes</SelectItem>
              </SelectGroup>
              <SelectGroup>
                <SelectLabel className="text-xs font-medium text-gray-400">Ordenar por proximidad a hoy</SelectLabel>
                <SelectItem value="closest">Más próximas primero</SelectItem>
                <SelectItem value="farthest">Más lejanas primero</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Results count */}
      <div className="mb-4 text-sm text-gray-500">
        {filteredBookings.length} {filteredBookings.length === 1 ? 'clase encontrada' : 'clases encontradas'}
      </div>

      {/* Classes List */}
      {filteredBookings.length > 0 ? (
        <div className="space-y-4">
          {filteredBookings.map((booking, idx) => {
            const isSelected = selectedIds.has(booking.id);
            return (
              <motion.div
                key={booking.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx * 0.05, 0.3) }}
                className="flex gap-3 items-start"
              >
                {selectionMode && (
                  <button
                    onClick={() => toggleSelection(booking.id)}
                    className={`mt-5 flex-shrink-0 w-6 h-6 rounded border-2 flex items-center justify-center transition-all ${
                      isSelected ? 'bg-red-500 border-red-500' : 'border-gray-300 hover:border-red-400 bg-white'
                    }`}
                  >
                    {isSelected && <X size={14} className="text-white" />}
                  </button>
                )}
                <div
                  className={`flex-1 transition-all ${selectionMode && isSelected ? 'ring-2 ring-red-400 rounded-xl' : ''}`}
                  onClick={selectionMode ? () => toggleSelection(booking.id) : undefined}
                  style={selectionMode ? { cursor: 'pointer' } : {}}
                >
                  <BookingCard
                    booking={booking}
                    userRole="teacher"
                    onEdit={(b) => setEditingBooking(b)}
                    onRefresh={loadBookings}
                  />
                  <ProgressNoteCard booking={booking} onUpdate={loadBookings} />
                </div>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className="text-center py-12">
          <Calendar className="mx-auto text-gray-300 mb-4" size={48} />
          <h3 className="font-medium text-[#404040] mb-2">No se encontraron clases</h3>
          <p className="text-gray-500 text-sm">
            {searchQuery || selectedStudent !== 'all' || dateRange.from || dateRange.to
              ? 'Intenta ajustar los filtros de búsqueda'
              : 'Aún no tienes clases registradas'}
          </p>
        </div>
      )}

      {/* Edit Dialog */}
      {editingBooking && (
        <EditBookingDialog
          booking={editingBooking}
          open={!!editingBooking}
          onClose={() => setEditingBooking(null)}
          onSave={loadBookings}
          userRole="teacher"
        />
      )}

      {/* Create Booking Dialog */}
      {teacher && (
        <CreateBookingDialog
          open={showCreateDialog}
          onOpenChange={setShowCreateDialog}
          teacher={teacher}
          onSuccess={loadBookings}
        />
      )}

      {/* Recurring Booking Dialog */}
      {teacher && (
        <CreateRecurringBookingDialog
          open={showRecurringDialog}
          onOpenChange={setShowRecurringDialog}
          teacher={teacher}
          onSuccess={loadBookings}
        />
      )}
    </div>
  );
}