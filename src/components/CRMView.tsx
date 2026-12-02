import React, { useState, useEffect } from 'react';
import { crmService, contactsService } from '../services/holded';
import { useAppContext } from '../context/AppContext';
import { Spinner } from './Spinner';
import { ContactsDirectoryModal } from './ContactsDirectoryModal';
import { FunnelManagerModal } from './FunnelManagerModal';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { formatSafeDate, parseSafeDate } from '../lib/dateUtils';
import { LayoutGrid, List, Plus, Trash2, Edit2, ChevronDown, ChevronUp, Check, X, Search, User as UserIcon, Phone, Users, Mail, Plane, Utensils, FileText, StickyNote, Clock, Calendar, TrendingUp, Target, RefreshCw, Globe, MapPin, Briefcase } from 'lucide-react';
import { cn } from '../lib/utils';

const ACTIVITY_TYPES = [
  { id: 'llamada', name: 'Llamada', icon: Phone, color: 'bg-blue-500' },
  { id: 'reunion', name: 'Reunión', icon: Users, color: 'bg-indigo-500' },
  { id: 'email', name: 'Email sent', icon: Mail, color: 'bg-slate-700' },
  { id: 'vuelo', name: 'Vuelo', icon: Plane, color: 'bg-sky-400' },
  { id: 'comida', name: 'Comida', icon: Utensils, color: 'bg-orange-400' },
  { id: 'tarea', name: 'Tarea', icon: Check, color: 'bg-green-500' },
  { id: 'nota', name: 'Nota', icon: StickyNote, color: 'bg-yellow-500' },
];

export function CRMView() {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const [funnels, setFunnels] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [selectedFunnel, setSelectedFunnel] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'won' | 'lost'>('open');
  // Ganadas/perdidas NO se cargan al entrar (cada página es una llamada a Holded): se piden por embudo al elegir el filtro.
  const [historyLoaded, setHistoryLoaded] = useState<Record<string, boolean>>({});
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loseTarget, setLoseTarget] = useState<any | null>(null);
  const [loseForm, setLoseForm] = useState({ reasonId: '', note: '' });
  const [isFunnelManagerOpen, setIsFunnelManagerOpen] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');

  const [isCreating, setIsCreating] = useState(false);
  const [newLead, setNewLead] = useState({ name: '', value: '', contactId: '', contactName: '', contactIsPerson: false, dueDate: '', ownerId: '' });
  const [contactSearch, setContactSearch] = useState('');
  const [showContactDropdown, setShowContactDropdown] = useState(false);
  const [searchedContacts, setSearchedContacts] = useState<any[]>([]);
  const [isSearchingContacts, setIsSearchingContacts] = useState(false);
  const [isContactsDirectoryOpen, setIsContactsDirectoryOpen] = useState(false);

  const [isCreatingContact, setIsCreatingContact] = useState(false);
  const [newContact, setNewContact] = useState({ 
    name: '', 
    trade_name: '',
    email: '', 
    phone: '', 
    mobile: '',
    code: '', 
    vat_number: '',
    website: '',
    isperson: true,
    type: 'client',
    address: '',
    city: '',
    postal_code: '',
    province: ''
  });

  const [selectedLead, setSelectedLead] = useState<any>(null);
  const [isEditingLead, setIsEditingLead] = useState(false);
  const [editLeadData, setEditLeadData] = useState<any>({ name: '', value: 0, dueDate: '', ownerId: '', probability: '', hot: false, tags: '' });
  const [statusUpdating, setStatusUpdating] = useState<number | null>(null);

  const [stagesOrder, setStagesOrder] = useState<Record<string, string[]>>({});

  useEffect(() => {
    if (!holdedApiKey) return;
    const query = contactSearch.trim();

    const timer = setTimeout(async () => {
      setIsSearchingContacts(true);
      try {
        let apiResults: any[] = [];
        if (query) {
          apiResults = await contactsService.searchContacts(holdedApiKey, { name: query, limit: 50 });
        }

        // Local matching across all loaded contacts from Holded database
        const qLower = query.toLowerCase();
        const localMatches = query 
          ? contacts.filter(c => 
              c.name?.toLowerCase().includes(qLower) || 
              c.tradeName?.toLowerCase().includes(qLower) ||
              c.email?.toLowerCase().includes(qLower) ||
              c.code?.toLowerCase().includes(qLower) ||
              c.mobile?.includes(query) ||
              c.phone?.includes(query)
            )
          : contacts;

        // Matches from existing CRM opportunities (leads)
        const leadContactMatches = leads
          .filter(l => {
            if (!l.contactName) return false;
            if (!query) return true;
            return l.contactName.toLowerCase().includes(qLower) ||
                   (l.personName && l.personName.toLowerCase().includes(qLower));
          })
          .map(l => ({
            id: l.contactId || l.id,
            name: l.contactName,
            tradeName: l.personName ? `Persona: ${l.personName}` : undefined,
            type: 'lead',
            fromLead: true
          }));

        // Combine into unified map deduplicated by ID and normalized name
        const combined = new Map<string, any>();
        
        // Priority 1: Direct API results from Holded v2
        for (const item of apiResults) {
          combined.set(item.id, item);
        }

        // Priority 2: Local matches from full Holded contacts cache
        for (const item of localMatches) {
          if (!combined.has(item.id)) {
            combined.set(item.id, item);
          }
        }

        // Priority 3: Contacts found in CRM opportunities
        for (const item of leadContactMatches) {
          const alreadyExists = Array.from(combined.values()).some(
            existing => existing.name?.toLowerCase() === item.name?.toLowerCase()
          );
          if (!alreadyExists && !combined.has(item.id)) {
            combined.set(item.id, item);
          }
        }

        let list = Array.from(combined.values());

        // Sort by relevance if there's a search term
        if (query) {
          list.sort((a, b) => {
            const aName = (a.name || '').toLowerCase();
            const bName = (b.name || '').toLowerCase();
            const aExact = aName === qLower;
            const bExact = bName === qLower;
            if (aExact && !bExact) return -1;
            if (!aExact && bExact) return 1;

            const aStarts = aName.startsWith(qLower);
            const bStarts = bName.startsWith(qLower);
            if (aStarts && !bStarts) return -1;
            if (!aStarts && bStarts) return 1;

            return aName.localeCompare(bName);
          });
        }

        setSearchedContacts(query ? list.slice(0, 50) : list.slice(0, 30));
      } catch (err) {
        console.warn('Fallback to local contacts search', err);
        const qLower = query.toLowerCase();
        const filtered = contacts.filter(c => 
          c.name?.toLowerCase().includes(qLower) || 
          c.tradeName?.toLowerCase().includes(qLower) ||
          c.email?.toLowerCase().includes(qLower) ||
          c.code?.toLowerCase().includes(qLower)
        );
        setSearchedContacts(filtered.slice(0, 30));
      } finally {
        setIsSearchingContacts(false);
      }
    }, query ? 200 : 0);

    return () => clearTimeout(timer);
  }, [contactSearch, holdedApiKey, contacts, leads]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('holded_stages_sort_order');
      if (saved) {
        setStagesOrder(JSON.parse(saved));
      }
    } catch (e) {
      console.error('Error loading stages orders from localStorage', e);
    }
  }, []);

  const saveStageOrder = (stageId: string, leadIds: string[]) => {
    const newOrder = { ...stagesOrder, [stageId]: leadIds };
    setStagesOrder(newOrder);
    try {
      localStorage.setItem('holded_stages_sort_order', JSON.stringify(newOrder));
    } catch (e) {
      console.error('Error saving stages order to localStorage', e);
    }
  };

  const getSortedStageLeads = (stageId: string, stageLeads: any[]) => {
    const savedOrder = stagesOrder[stageId] || [];
    return [...stageLeads].sort((a, b) => {
      const indexA = savedOrder.indexOf(a.id);
      const indexB = savedOrder.indexOf(b.id);
      if (indexA !== -1 && indexB !== -1) return indexA - indexB;
      if (indexA !== -1) return -1;
      if (indexB !== -1) return 1;
      return 0;
    });
  };

  const moveLeadInStage = (leadId: string, stageId: string, direction: 'up' | 'down', stageLeads: any[]) => {
    const sortedLeads = getSortedStageLeads(stageId, stageLeads);
    const leadIds = sortedLeads.map(l => l.id);
    const index = leadIds.indexOf(leadId);
    if (index === -1) return;

    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= leadIds.length) return;

    // Swap elements
    const temp = leadIds[index];
    leadIds[index] = leadIds[targetIndex];
    leadIds[targetIndex] = temp;

    saveStageOrder(stageId, leadIds);
  };

  const handleDropOnLead = async (draggedLeadId: string, targetLeadId: string, stageId: string, stageLeads: any[]) => {
    if (draggedLeadId === targetLeadId) return;

    const draggedLead = leads.find(l => l.id === draggedLeadId);
    if (!draggedLead) return;
    const isChangingStage = draggedLead.stageId !== stageId;

    if (isChangingStage) {
      try {
        await crmService.updateLeadStage(holdedApiKey, draggedLeadId, stageId);
        setLeads(prev => prev.map(l => l.id === draggedLeadId ? { ...l, stageId } : l));
        if (selectedLead?.id === draggedLeadId) {
          setSelectedLead(prev => ({ ...prev, stageId }));
        }
      } catch (e) {
        alert("Error actualizando etapa");
        return;
      }
    }

    // Now compute the new order in this stage
    const currentTargetLeads = getSortedStageLeads(stageId, stageLeads);
    let leadIds = currentTargetLeads.map(l => l.id).filter(id => id !== draggedLeadId);

    const targetIndex = leadIds.indexOf(targetLeadId);
    if (targetIndex !== -1) {
      leadIds.splice(targetIndex, 0, draggedLeadId);
    } else {
      leadIds.push(draggedLeadId);
    }

    saveStageOrder(stageId, leadIds);
  };
  
  const [activities, setActivities] = useState<any[]>([]);
  const [loadingActivities, setLoadingActivities] = useState(false);
  const [isAddingActivity, setIsAddingActivity] = useState(false);
  const [newActivity, setNewActivity] = useState({ 
    title: '', 
    type: 'llamada', 
    date: format(new Date(), 'yyyy-MM-dd'),
    startTime: format(new Date(), 'HH:mm'),
    endTime: format(new Date(Date.now() + 3600000), 'HH:mm'),
    notes: '',
    completed: false
  });

  const loadData = async () => {
    if (!holdedApiKey) return;
    try {
      setLoading(true);
      setError(null);
      const [funnelsData, leadsData] = await Promise.all([
        crmService.getFunnels(holdedApiKey),
        crmService.getLeads(holdedApiKey, { status: 'open' })
      ]);
      const funnelsArray = Array.isArray(funnelsData) ? funnelsData : [];
      setFunnels(funnelsArray);
      setLeads(Array.isArray(leadsData) ? leadsData : []);
      setHistoryLoaded({});
      if (funnelsArray.length > 0 && !selectedFunnel) {
        setSelectedFunnel(funnelsArray[0].id);
      }
    } catch (err: any) {
      setError(err.message || 'Error al cargar los datos del CRM');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [holdedApiKey]);

  // Ganadas / perdidas del embudo elegido: 1-3 llamadas, solo la primera vez que se piden
  useEffect(() => {
    if (!holdedApiKey || !selectedFunnel || statusFilter === 'open') return;
    const need = (statusFilter === 'all' ? ['won', 'lost'] : [statusFilter]) as ('won' | 'lost')[];
    const missing = need.filter(st => !historyLoaded[`${selectedFunnel}:${st}`]);
    if (missing.length === 0) return;
    setLoadingHistory(true);
    Promise.all(missing.map(st => crmService.getLeads(holdedApiKey, { status: st, funnelId: selectedFunnel, maxPages: 3 })))
      .then(results => {
        const incoming = results.flat();
        setLeads(prev => {
          const ids = new Set(prev.map(l => l.id));
          return [...prev, ...incoming.filter(l => !ids.has(l.id))];
        });
        setHistoryLoaded(prev => ({ ...prev, ...Object.fromEntries(missing.map(st => [`${selectedFunnel}:${st}`, true])) }));
      })
      .catch(() => alert('No se pudieron cargar las oportunidades ganadas/perdidas'))
      .finally(() => setLoadingHistory(false));
  }, [statusFilter, selectedFunnel, holdedApiKey, historyLoaded]);

  useEffect(() => {
    if (selectedLead && holdedApiKey) {
      const fetchActivities = async () => {
        setLoadingActivities(true);
        try {
          const res = await crmService.getActivities(holdedApiKey, selectedLead.id);
          setActivities(Array.isArray(res) ? res : []);
        } catch (e) {
          setActivities([]);
        } finally {
          setLoadingActivities(false);
        }
      };
      fetchActivities();
    }
  }, [selectedLead, holdedApiKey]);

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdedApiKey || !selectedLead) return;
    try {
      const startDateTime = parseSafeDate(`${newActivity.date}T${newActivity.startTime}`) || new Date();
      const endDateTime = parseSafeDate(`${newActivity.date}T${newActivity.endTime}`) || new Date(startDateTime.getTime() + 3600000);
      
      await crmService.createActivity(holdedApiKey, {
        name: newActivity.title || ACTIVITY_TYPES.find(t => t.id === newActivity.type)?.name,
        kind: newActivity.type,
        startDate: Math.floor(startDateTime.getTime() / 1000),
        duration: Math.max(0, Math.floor((endDateTime.getTime() - startDateTime.getTime()) / 1000)),
        desc: newActivity.notes,
        leadId: selectedLead.id,
        userId: holdedUserId || selectedLead.userId || undefined,
        contactId: selectedLead.contactId || undefined,
        contactName: selectedLead.contactName || undefined,
        status: newActivity.completed ? 1 : 0
      });
      const res = await crmService.getActivities(holdedApiKey, selectedLead.id);
      setActivities(Array.isArray(res) ? res : []);
      setIsAddingActivity(false);
      setNewActivity({ 
        title: '', 
        type: 'llamada', 
        date: format(new Date(), 'yyyy-MM-dd'),
        startTime: format(new Date(), 'HH:mm'),
        endTime: format(new Date(Date.now() + 3600000), 'HH:mm'),
        notes: '',
        completed: false
      });
    } catch(e: any) {
      alert("Error creando actividad: " + (e?.message || String(e)));
    }
  };

  const handleDeleteActivity = async (activityId: string) => {
     if (!holdedApiKey || !selectedLead) return;
     try {
       // Note: holdedService needs deleteActivity, but we can call it directly if available or use generic
       // For now, let's just alert that it's a future enhancement if not in service
       alert("Función de eliminar actividad se integrará próximamente");
     } catch(e) {}
  };

  const handleUpdateStage = async (leadId: string, stageId: string) => {
    if (!holdedApiKey) return;
    try {
      await crmService.updateLeadStage(holdedApiKey, leadId, stageId);
      setLeads(prev => prev.map(l => l.id === leadId ? { ...l, stageId } : l));
      if (selectedLead?.id === leadId) setSelectedLead(prev => ({...prev, stageId}));
    } catch(e) {
      alert("Error actualizando etapa");
    }
  };

  const handleDeleteLead = async (leadId: string) => {
    if (!holdedApiKey || !window.confirm('¿Seguro que deseas eliminar esta oportunidad?')) return;
    try {
      await crmService.deleteLead(holdedApiKey, leadId);
      setLeads(prev => prev.filter(l => l.id !== leadId));
      if (selectedLead?.id === leadId) setSelectedLead(null);
    } catch(e) {
      alert("Error eliminando lead");
    }
  };

  const handleSaveLeadEdit = async () => {
    if (!holdedApiKey || !selectedLead) return;
    try {
      const d = editLeadData;
      const payload: any = {
        name: d.name,
        value: d.value,
        dueDate: d.dueDate || null,
        ownerId: d.ownerId || null,
        probability: d.probability === '' ? null : Number(d.probability),
        hot: Boolean(d.hot),
        tags: String(d.tags || '').split(',').map((t: string) => t.trim()).filter(Boolean)
      };
      const updated = await crmService.updateLead(holdedApiKey, selectedLead.id, payload);
      const merged = { ...selectedLead, ...(updated && updated.id ? updated : { ...payload, userId: payload.ownerId }) };
      setLeads(prev => prev.map(l => l.id === selectedLead.id ? merged : l));
      setSelectedLead(merged);
      setIsEditingLead(false);
    } catch (e: any) {
      alert("Error actualizando oportunidad: " + (e?.message || ''));
    }
  };

  const openLead = (lead: any) => {
    setSelectedLead(lead);
    setIsEditingLead(false);
    setEditLeadData({
      name: lead.name || '',
      value: lead.value || 0,
      dueDate: lead.dueDate ? String(lead.dueDate).slice(0, 10) : '',
      ownerId: lead.userId || '',
      probability: lead.probability ?? '',
      hot: Boolean(lead.hot),
      tags: (lead.tags || []).join(', ')
    });
  };

  const applyLeadChange = (id: string, patch: any) => {
    setLeads(prev => prev.map(l => l.id === id ? { ...l, ...patch } : l));
    setSelectedLead((prev: any) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  };

  // Ganada / Perdida (con motivo) / Reabrir -> endpoints propios de CRM v2
  const handleUpdateLeadStatus = async (status: number) => {
    if (!holdedApiKey || !selectedLead) return;
    if (status === 2) {
      setLoseForm({ reasonId: '', note: '' });
      setLoseTarget(selectedLead);
      return;
    }
    try {
      setStatusUpdating(status);
      if (status === 1) await crmService.winLead(holdedApiKey, selectedLead.id);
      else await crmService.reopenLead(holdedApiKey, selectedLead.id);
      applyLeadChange(selectedLead.id, { status, lostReasonId: null, lostNote: null, closedAt: status === 1 ? new Date().toISOString() : null });
    } catch (e: any) {
      alert("Error actualizando estado de la oportunidad: " + (e?.message || ''));
    } finally {
      setStatusUpdating(null);
    }
  };

  const handleConfirmLose = async () => {
    if (!holdedApiKey || !loseTarget) return;
    try {
      setStatusUpdating(2);
      await crmService.loseLead(holdedApiKey, loseTarget.id, loseForm.reasonId || null, loseForm.note || null);
      applyLeadChange(loseTarget.id, { status: 2, lostReasonId: loseForm.reasonId || null, lostNote: loseForm.note || null, closedAt: new Date().toISOString() });
      setLoseTarget(null);
    } catch (e: any) {
      alert("Error al marcar como perdida: " + (e?.message || ''));
    } finally {
      setStatusUpdating(null);
    }
  };

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdedApiKey || !newContact.name.trim()) return;
    try {
      const payload: any = {
        name: newContact.name.trim(),
        is_person: newContact.isperson,
        type: newContact.type
      };
      if (newContact.trade_name.trim()) payload.trade_name = newContact.trade_name.trim();
      if (newContact.email.trim()) payload.email = newContact.email.trim();
      if (newContact.phone.trim()) payload.phone = newContact.phone.trim();
      if (newContact.mobile.trim()) payload.mobile = newContact.mobile.trim();
      if (newContact.code.trim()) payload.code = newContact.code.trim();
      if (newContact.vat_number.trim()) payload.vat_number = newContact.vat_number.trim();
      if (newContact.website.trim()) payload.website = newContact.website.trim();

      if (newContact.address || newContact.city || newContact.postal_code || newContact.province) {
        payload.bill_address = {
          address: newContact.address.trim() || null,
          city: newContact.city.trim() || null,
          postal_code: newContact.postal_code.trim() || null,
          province: newContact.province.trim() || null
        };
      }

      const res = await contactsService.createContact(holdedApiKey, payload);
      if (res && res.id) {
        const createdContact = { 
          id: res.id, 
          name: newContact.name, 
          tradeName: newContact.trade_name,
          email: newContact.email,
          phone: newContact.phone,
          mobile: newContact.mobile,
          code: newContact.code,
          isperson: newContact.isperson,
          isPerson: newContact.isperson,
          type: newContact.type
        };
        setContacts(prev => [createdContact, ...prev]);
        setSearchedContacts(prev => [createdContact, ...prev]);
        setNewLead(prev => ({ ...prev, contactId: res.id, contactName: newContact.name, contactIsPerson: Boolean(newContact.isperson) }));
        setContactSearch(newContact.name);
        setIsCreatingContact(false);
        setShowContactDropdown(false);
      } else {
        alert("Error al guardar el contacto en Holded.");
      }
    } catch(err: any) {
      alert("Error al crear el contacto en Holded: " + (err.message || String(err)));
    }
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdedApiKey || !selectedFunnel) return;
    const firstStage = currentFunnelInfo?.stages?.[0]?.stageId || '';
    const isMember = (currentFunnelInfo?.members || []).some((m: any) => m.id === (newLead.ownerId || holdedUserId));
    try {
      const created = await crmService.createLead(holdedApiKey, {
        name: newLead.name || newLead.contactName,
        funnelId: selectedFunnel,
        stageId: firstStage,
        value: newLead.value === '' ? 0 : Number(newLead.value),
        dueDate: newLead.dueDate || null,
        ownerId: newLead.ownerId || (isMember ? holdedUserId : null),
        ...(newLead.contactIsPerson ? { personId: newLead.contactId } : { companyId: newLead.contactId })
      });
      // Se añade a la lista sin volver a descargar el CRM
      if (created && created.id) setLeads(prev => [created, ...prev]);
      else await loadData();
      setIsCreating(false);
      setNewLead({ name: '', value: '', contactId: '', contactName: '', contactIsPerson: false, dueDate: '', ownerId: '' });
      setContactSearch('');
    } catch(e: any) {
      alert("Error creando oportunidad: " + (e?.message || ''));
    }
  };

  const currentFunnelInfo = funnels.find(f => f.id === selectedFunnel);
  const currentLeads = leads.filter(l => {
    if (l.funnelId !== selectedFunnel) return false;
    if (statusFilter === 'open' && l.status !== 0) return false;
    if (statusFilter === 'won' && l.status !== 1) return false;
    if (statusFilter === 'lost' && l.status !== 2 && l.status !== -1) return false;

    if (leadSearch.trim()) {
      const q = leadSearch.toLowerCase().trim();
      const name = (l.name || '').toLowerCase();
      const contactName = (l.contactName || '').toLowerCase();
      const personName = (l.personName || '').toLowerCase();
      const value = String(l.value || '');
      const tags = Array.isArray(l.tags) ? l.tags.join(' ').toLowerCase() : '';
      const matches = name.includes(q) || contactName.includes(q) || personName.includes(q) || value.includes(q) || tags.includes(q);
      if (!matches) return false;
    }

    return true;
  });
  const filteredContacts = contacts.filter(c => c.name?.toLowerCase().includes(contactSearch.toLowerCase()));

  const funnelStats = React.useMemo(() => {
    const funnelLeads = leads.filter(l => l.funnelId === selectedFunnel);
    const openLeads = funnelLeads.filter(l => l.status === 0);
    const wonLeads = funnelLeads.filter(l => l.status === 1);
    const lostLeads = funnelLeads.filter(l => l.status === 2 || l.status === -1);
    
    const openValue = openLeads.reduce((sum, l) => sum + (Number(l.value) || 0), 0);
    const wonValue = wonLeads.reduce((sum, l) => sum + (Number(l.value) || 0), 0);
    const lostValue = lostLeads.reduce((sum, l) => sum + (Number(l.value) || 0), 0);
    
    const totalClosed = wonLeads.length + lostLeads.length;
    const historyReady = !!historyLoaded[`${selectedFunnel}:won`] && !!historyLoaded[`${selectedFunnel}:lost`];
    const conversionRate = historyReady && totalClosed > 0 ? Math.round((wonLeads.length / totalClosed) * 100) : null;
    
    return {
      openCount: openLeads.length,
      openValue,
      wonCount: wonLeads.length,
      wonValue,
      lostCount: lostLeads.length,
      lostValue,
      totalCount: funnelLeads.length,
      conversionRate
    };
  }, [leads, selectedFunnel, historyLoaded]);

  if (loading && leads.length === 0) return <Spinner />;

  if (error && funnels.length === 0) {
    return (
      <div className="p-6 h-full flex items-center justify-center bg-gray-50/50">
        <div className="max-w-sm bg-white border border-amber-200 rounded-xl p-4 text-sm space-y-3 shadow-sm">
          <p className="font-bold text-amber-800">No se pudo cargar el CRM</p>
          <p className="text-xs text-amber-700 break-words">{error}</p>
          <button onClick={() => loadData()} className="w-full bg-blue-600 text-white rounded-lg py-2 text-sm font-bold">Reintentar</button>
        </div>
      </div>
    );
  }

  if (!loading && funnels.length === 0) {
    return (
      <div className="p-6 h-full flex items-center justify-center bg-gray-50/50">
        <div className="max-w-sm bg-white border border-gray-200 rounded-xl p-4 text-sm space-y-3 shadow-sm text-center">
          <p className="font-bold text-gray-800">No hay embudos disponibles</p>
          <p className="text-xs text-gray-500">Holded no ha devuelto ningún embudo para tu cuenta. Puedes crear uno nuevo o reintentar.</p>
          <div className="flex gap-2">
            <button onClick={() => setIsFunnelManagerOpen(true)} className="flex-1 bg-blue-600 text-white rounded-lg py-2 text-sm font-bold">Crear embudo</button>
            <button onClick={() => loadData()} className="flex-1 border border-gray-200 rounded-lg py-2 text-sm font-bold text-gray-600">Reintentar</button>
          </div>
        </div>
        <FunnelManagerModal isOpen={isFunnelManagerOpen} onClose={() => setIsFunnelManagerOpen(false)} funnels={funnels} onChanged={async (id) => { await loadData(); if (id) setSelectedFunnel(id); }} />
      </div>
    );
  }

  return (
    <div className="p-4 pb-1 space-y-3 h-full flex flex-col bg-gray-50/50">
      <div className="flex justify-between items-center bg-white p-3 rounded-lg border border-gray-200 shadow-sm relative z-10 gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          {/* Funnel Selector */}
          <div className="min-w-[150px] max-w-[220px]">
            <select 
              value={selectedFunnel}
              onChange={e => setSelectedFunnel(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded px-2.5 py-1.5 text-sm font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
               {funnels.map(f => (
                  <option key={f.id} value={f.id}>{f.name}</option>
               ))}
            </select>
          </div>

          {/* Quick Search for Opportunities */}
          <div className="relative flex-1 max-w-[320px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <input 
              type="text"
              placeholder="Buscar oportunidad o contacto..."
              value={leadSearch}
              onChange={e => setLeadSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-gray-50 hover:bg-gray-100/70 focus:bg-white border border-gray-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-gray-800 placeholder:text-gray-400 transition-all font-medium"
            />
            {leadSearch && (
              <button
                type="button"
                onClick={() => setLeadSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 rounded-full"
                title="Limpiar búsqueda"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Reload button */}
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded border border-gray-200 text-xs font-semibold transition-colors disabled:opacity-50"
            title="Recargar oportunidades de Holded"
          >
            <RefreshCw size={14} className={cn(loading && "animate-spin text-blue-600")} />
          </button>

          {/* Button Direct Contacts Directory v2 */}
          <button
            type="button"
            onClick={() => setIsContactsDirectoryOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md border border-blue-200 text-xs font-semibold transition-colors"
            title="Búsqueda y Directorio de Contactos (Holded v2)"
          >
            <Users size={14} />
            <span className="hidden sm:inline">Contactos (v2)</span>
          </button>

          <button
            onClick={() => setIsFunnelManagerOpen(true)}
            className="px-2.5 py-1.5 text-[11px] font-bold rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 flex items-center gap-1.5"
            title="Crear, editar o eliminar embudos"
          >
            <Briefcase size={13} /> <span className="hidden sm:inline">Embudos</span>
          </button>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 bg-gray-100 p-1 rounded-md border border-gray-200/50">
            <span className="text-[10px] font-bold text-gray-400 uppercase px-1.5">Filtro:</span>
            {(['all', 'open', 'won', 'lost'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={cn(
                  "px-2 py-1 text-[10px] font-bold rounded transition-all uppercase tracking-tight",
                  statusFilter === s 
                    ? "bg-white shadow-sm text-blue-600 scale-105" 
                    : "text-gray-400 hover:text-gray-600"
                )}
              >
                {s === 'all' ? 'Todos' : s === 'open' ? 'En curso' : s === 'won' ? 'Ganadas' : 'Perdidas'}
              </button>
            ))}
            {loadingHistory && <span className="text-[10px] text-gray-400 px-1 animate-pulse">cargando…</span>}
          </div>

          {/* View Toggle */}
          <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-md border border-gray-200/50">
            <button 
              onClick={() => setViewMode('kanban')}
              className={cn("p-1.5 rounded transition-all", viewMode === 'kanban' ? "bg-white shadow-sm text-blue-600 scale-105" : "text-gray-500 hover:text-gray-700")}
            >
              <LayoutGrid size={16} />
            </button>
            <button 
              onClick={() => setViewMode('list')}
              className={cn("p-1.5 rounded transition-all", viewMode === 'list' ? "bg-white shadow-sm text-blue-600 scale-105" : "text-gray-500 hover:text-gray-700")}
            >
              <List size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Search active notification banner */}
      {leadSearch.trim() && (
        <div className="flex items-center justify-between bg-blue-50/80 border border-blue-100 px-3.5 py-1.5 rounded-lg text-xs text-blue-900 animate-in fade-in">
          <div className="flex items-center gap-2 truncate">
            <Search size={13} className="text-blue-600 shrink-0" />
            <span className="truncate">
              Buscando en oportunidades: <strong className="font-semibold text-blue-950">"{leadSearch}"</strong> ({currentLeads.length} {currentLeads.length === 1 ? 'coincidencia' : 'coincidencias'})
            </span>
          </div>
          <button
            type="button"
            onClick={() => setLeadSearch('')}
            className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 underline shrink-0 ml-3 cursor-pointer"
          >
            Limpiar filtro
          </button>
        </div>
      )}

      {/* KPI Dashboard Summary Banner */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-in fade-in duration-300">
        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center shrink-0">
            <LayoutGrid size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Oportunidades</p>
            <h3 className="text-sm font-bold text-gray-800 mt-0.5">
              {funnelStats.totalCount} leads
              {leadSearch.trim() && (
                <span className="text-xs font-normal text-blue-600 ml-1.5">
                  ({currentLeads.length} {currentLeads.length === 1 ? 'coincidencia' : 'coincidencias'})
                </span>
              )}
            </h3>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center shrink-0">
            <TrendingUp size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">En Curso (Pipeline)</p>
            <h3 className="text-sm font-bold text-gray-800 mt-0.5 truncate">€{funnelStats.openValue.toLocaleString()}</h3>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 bg-green-50 text-green-600 rounded-xl flex items-center justify-center shrink-0">
            <Target size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Ganado (Won)</p>
            <h3 className="text-sm font-bold text-green-600 mt-0.5 truncate">€{funnelStats.wonValue.toLocaleString()}</h3>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-50 text-purple-600 rounded-xl flex items-center justify-center shrink-0">
            <Check size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Conversión</p>
            <h3 className="text-sm font-bold text-gray-800 mt-0.5">{funnelStats.conversionRate === null ? '—' : `${funnelStats.conversionRate}%`}</h3>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto -mx-4 px-4 pb-1">
        {viewMode === 'list' ? (
          <div className="space-y-2">
            {currentLeads.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center max-w-md mx-auto my-8 shadow-sm">
                <div className="w-12 h-12 bg-gray-100 text-gray-400 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Search size={20} />
                </div>
                <h4 className="text-sm font-bold text-gray-800">No se encontraron oportunidades</h4>
                <p className="text-xs text-gray-500 mt-1">
                  {leadSearch.trim() ? `No hay resultados para "${leadSearch}"` : 'No hay oportunidades en este embudo o filtro'}
                </p>
                {leadSearch.trim() && (
                  <button
                    onClick={() => setLeadSearch('')}
                    className="mt-3 px-3 py-1.5 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
                  >
                    Limpiar búsqueda
                  </button>
                )}
              </div>
            ) : (
              currentLeads.map(lead => {
                const stageName = currentFunnelInfo?.stages?.find((s:any) => s.stageId === lead.stageId)?.name || 'Desconocido';
                return (
                  <div key={lead.id} onClick={() => openLead(lead)} className={`bg-white p-3 rounded-xl border-l-4 border-y border-r border-gray-200 flex justify-between items-center group cursor-pointer hover:shadow-md transition-all ${lead.status === 1 ? 'border-l-green-500' : (lead.status === 2 || lead.status === -1 ? 'border-l-red-500 opacity-70' : 'border-l-blue-400')}`}>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-semibold text-gray-800 truncate">{lead.name || lead.contactName || '(Sin nombre)'}</h4>
                      <div className="flex items-center text-[10px] text-gray-500 mt-1 gap-2">
                         <span className="bg-gray-100 px-2 py-0.5 rounded font-bold uppercase tracking-wider">{stageName}</span>
                         <span className="text-green-600 font-bold bg-green-50 px-2 py-0.5 rounded">{lead.value > 0 ? `€${lead.value}` : ''}</span>
                      </div>
                    </div>
                    <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={(e) => { e.stopPropagation(); handleDeleteLead(lead.id) }} className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-full transition-colors">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="flex gap-4 h-full pb-1 overflow-x-auto snap-x snap-mandatory pr-4">
            {currentFunnelInfo?.stages?.map((stage: any) => {
              const stageLeads = currentLeads.filter(l => l.stageId === stage.stageId);
              const sortedLeads = getSortedStageLeads(stage.stageId, stageLeads);
              return (
                <div 
                  key={stage.stageId} 
                  className="w-80 min-w-[320px] shrink-0 bg-gray-100/50 rounded-2xl flex flex-col snap-start border border-gray-200/60"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const leadId = e.dataTransfer.getData('text/plain');
                    if (leadId && leadId.startsWith('lead-')) {
                      handleUpdateStage(leadId.replace('lead-', ''), stage.stageId);
                    }
                  }}
                >
                  <div className="p-4 border-b border-gray-200/50 flex justify-between items-center">
                    <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest">{stage.name}</h3>
                    <span className="text-[10px] bg-white border border-gray-200 text-gray-600 px-2 py-1 rounded-full font-bold shadow-sm">{sortedLeads.length}</span>
                  </div>
                  <div className="p-2 flex-1 overflow-y-auto space-y-2">
                    {sortedLeads.map((lead, index) => (
                      <div 
                        key={lead.id} 
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', `lead-${lead.id}`);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                        }}
                        onDrop={async (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const rawDraggedId = e.dataTransfer.getData('text/plain');
                          if (rawDraggedId && rawDraggedId.startsWith('lead-')) {
                            const draggedLeadId = rawDraggedId.replace('lead-', '');
                            await handleDropOnLead(draggedLeadId, lead.id, stage.stageId, stageLeads);
                          }
                        }}
                        onClick={() => openLead(lead)} 
                        className={`bg-white p-4 rounded-xl shadow-sm cursor-pointer hover:shadow-md transition-all active:scale-95 border-2 relative group ${lead.status === 1 ? 'border-green-400 bg-green-50/10' : (lead.status === 2 || lead.status === -1 ? 'border-red-200 opacity-60' : 'border-gray-200 hover:border-blue-400')}`}
                      >
                        <div className="flex justify-between items-start gap-2 mb-2">
                          <h4 className="text-sm font-semibold text-gray-800 leading-tight truncate flex-1">{lead.name || lead.contactName || '(Sin nombre)'}</h4>
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={index === 0}
                              onClick={() => moveLeadInStage(lead.id, stage.stageId, 'up', stageLeads)}
                              className="p-1 rounded bg-gray-50 hover:bg-gray-150 text-gray-500 hover:text-gray-800 transition-colors disabled:opacity-20 disabled:hover:bg-gray-50 cursor-pointer"
                              title="Subir interés"
                            >
                              <ChevronUp size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={index === sortedLeads.length - 1}
                              onClick={() => moveLeadInStage(lead.id, stage.stageId, 'down', stageLeads)}
                              className="p-1 rounded bg-gray-50 hover:bg-gray-150 text-gray-500 hover:text-gray-800 transition-colors disabled:opacity-20 disabled:hover:bg-gray-50 cursor-pointer"
                              title="Bajar interés"
                            >
                              <ChevronDown size={13} />
                            </button>
                          </div>
                        </div>
                        <div className="flex justify-between items-end">
                          <span className="text-xs font-bold text-green-700 bg-green-50 px-2 py-1 rounded-lg">
                            {lead.value > 0 ? `€${lead.value}` : '-'}
                          </span>
                          <div className="text-[10px] text-gray-400 font-mono tracking-tighter">LEAD: {lead.id.substring(0, 6)}</div>
                        </div>
                      </div>
                    ))}
                    {sortedLeads.length === 0 && (
                      <div className="h-24 border-2 border-dashed border-gray-200/60 rounded-xl flex items-center justify-center text-gray-400 text-xs font-medium">
                        Sin oportunidades
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <button 
        onClick={() => setIsCreating(true)}
        className="fixed bottom-14 right-4 w-12 h-12 bg-blue-600 text-white rounded-full flex items-center justify-center shadow-lg hover:bg-blue-700 hover:scale-105 transition-all z-30"
        title="Nueva oportunidad"
      >
        <Plus size={24} />
      </button>

      {/* MODAL CREAR LEAD CON BÚSQUEDA V2 DE CONTACTOS */}
      {isCreating && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
             <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
               <div>
                 <h3 className="font-bold text-gray-800 text-base">Nueva oportunidad</h3>
                 <p className="text-xs text-gray-400">Asocia un contacto verificado con Holded API v2</p>
               </div>
               <button onClick={() => setIsCreating(false)} className="text-gray-400 hover:text-gray-600 p-1 rounded-full hover:bg-gray-200">
                 <X size={20} />
               </button>
             </div>
             <form onSubmit={handleCreateLead} className="p-6 space-y-4">
               <div>
                 <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">Nombre oportunidad *</label>
                 <input 
                   type="text" required autoFocus
                   value={newLead.name} onChange={e => setNewLead({...newLead, name: e.target.value})}
                   className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                   placeholder="Ej. Implantación Jota Jota"
                 />
               </div>
               <div className="relative">
                 <div className="flex justify-between items-center mb-1.5">
                   <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider">Contacto (Holded v2) *</label>
                   <button
                     type="button"
                     onClick={() => setIsContactsDirectoryOpen(true)}
                     className="text-[11px] text-blue-600 hover:underline font-semibold flex items-center gap-1"
                   >
                     <Users size={12} /> Directorio completo
                   </button>
                 </div>
                 <div className="relative">
                   <input 
                     type="text" required
                     value={contactSearch}
                     onChange={e => { setContactSearch(e.target.value); setShowContactDropdown(true); }}
                     onFocus={() => setShowContactDropdown(true)}
                     className="w-full border border-gray-200 rounded-xl pl-10 pr-10 py-3 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                     placeholder="Buscar en todos los contactos de Holded (nombre, CIF, email...)..."
                   />
                   <Search className="absolute left-3.5 top-3.5 text-gray-400" size={16} />
                   {isSearchingContacts && (
                     <RefreshCw className="absolute right-3.5 top-3.5 text-blue-600 animate-spin" size={16} />
                   )}
                 </div>

                 {showContactDropdown && (
                    <div className="absolute z-50 w-full mt-2 bg-white rounded-xl shadow-2xl border border-gray-100 max-h-52 overflow-y-auto divide-y divide-gray-50">
                        {isSearchingContacts && (
                          <div className="p-3 text-xs text-blue-600 flex items-center justify-center gap-2 bg-blue-50/50">
                            <RefreshCw size={14} className="animate-spin" /> Buscando en Holded v2...
                          </div>
                        )}

                        {searchedContacts.length === 0 && !isSearchingContacts ? (
                          <div className="p-3 text-center">
                            <p className="text-xs text-gray-400 mb-2">No se encontró ningún contacto</p>
                            <button
                              type="button"
                              onClick={() => {
                                setNewContact(prev => ({
                                  ...prev,
                                  name: contactSearch,
                                }));
                                setIsCreatingContact(true);
                                setShowContactDropdown(false);
                              }}
                              className="w-full text-center px-3 py-2 text-xs bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 font-semibold flex items-center justify-center gap-1.5"
                            >
                              <Plus size={14} /> Crear "{contactSearch || 'nuevo contacto'}" en Holded
                            </button>
                          </div>
                        ) : (
                          <>
                            {searchedContacts.map(c => {
                              const isSelected = newLead.contactId === c.id;
                              return (
                                <div 
                                  key={c.id} 
                                  onClick={() => { 
                                    setNewLead({...newLead, contactId: c.id, contactName: c.name, contactIsPerson: Boolean(c.isPerson ?? c.is_person)}); 
                                    setContactSearch(c.name); 
                                    setShowContactDropdown(false); 
                                  }} 
                                  className={cn(
                                    "px-3.5 py-2.5 text-xs hover:bg-blue-50/80 cursor-pointer flex justify-between items-center transition-colors",
                                    isSelected ? "bg-blue-50 font-bold" : ""
                                  )}
                                >
                                  <div className="min-w-0 flex-1 pr-2">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-semibold text-gray-800 truncate">{c.name}</span>
                                      {c.tradeName && c.tradeName !== c.name && (
                                        <span className="text-[10px] text-gray-400">({c.tradeName})</span>
                                      )}
                                      <span className="text-[9px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-mono">
                                        {c.isPerson ?? c.is_person ? 'Persona' : 'Empresa'}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-gray-400 mt-0.5 flex gap-2">
                                      {c.email && <span className="truncate">{c.email}</span>}
                                      {c.code && <span className="font-mono">{c.code}</span>}
                                    </div>
                                  </div>
                                  {isSelected && <Check size={14} className="text-blue-600 shrink-0" />}
                                </div>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => {
                                setNewContact(prev => ({
                                  ...prev,
                                  name: contactSearch,
                                }));
                                setIsCreatingContact(true);
                                setShowContactDropdown(false);
                              }}
                              className="w-full text-left px-3.5 py-2.5 text-xs text-blue-600 hover:bg-blue-50 font-semibold flex items-center gap-1.5 bg-gray-50/50"
                            >
                              <Plus size={14} /> + Crear nuevo contacto en Holded...
                            </button>
                          </>
                        )}
                    </div>
                 )}
               </div>
               <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">Valor (€)</label>
                  <input 
                    type="number" step="0.01" value={newLead.value} onChange={e => setNewLead({...newLead, value: e.target.value})}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none"
                    placeholder="0.00"
                  />
               </div>
               <div className="grid grid-cols-2 gap-3">
                 <div>
                   <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">Cierre previsto</label>
                   <input type="date" value={newLead.dueDate} onChange={e => setNewLead({...newLead, dueDate: e.target.value})} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm" />
                 </div>
                 <div>
                   <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">Responsable</label>
                   <select value={newLead.ownerId} onChange={e => setNewLead({...newLead, ownerId: e.target.value})} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm">
                     <option value="">Yo (por defecto)</option>
                     {(currentFunnelInfo?.members || []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}
                   </select>
                 </div>
               </div>
               <button type="submit" disabled={!newLead.contactId} className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm shadow-lg hover:bg-blue-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                 <Check size={16} /> Crear Oportunidad
               </button>
             </form>
          </div>
        </div>
      )}

      {/* MODAL CREAR CONTACTO V2 */}
      {isCreatingContact && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[70] flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <div>
                <h3 className="font-bold text-gray-800 text-base">Crear Contacto (Holded v2)</h3>
                <p className="text-xs text-gray-400">Creación directa en la base de datos de Holded</p>
              </div>
              <button 
                type="button"
                onClick={() => setIsCreatingContact(false)} 
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-full hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateContact} className="p-6 overflow-y-auto space-y-4">
              {/* Tipo de Contacto (Persona / Empresa) */}
              <div>
                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2">
                  Tipo de Persona Jurídica
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setNewContact({ ...newContact, isperson: true })}
                    className={cn(
                      'py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all',
                      newContact.isperson
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-gray-200 hover:bg-gray-50 text-gray-600'
                    )}
                  >
                    <UserIcon size={16} /> Persona física
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewContact({ ...newContact, isperson: false })}
                    className={cn(
                      'py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all',
                      !newContact.isperson
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-gray-200 hover:bg-gray-50 text-gray-600'
                    )}
                  >
                    <Users size={16} /> Empresa / Sociedad
                  </button>
                </div>
              </div>

              {/* Tipo / Clasificación */}
              <div>
                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                  Tipo de Contacto (Holded)
                </label>
                <select
                  value={newContact.type}
                  onChange={(e) => setNewContact({ ...newContact, type: e.target.value })}
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-gray-700 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none bg-white"
                >
                  <option value="client">Cliente (client)</option>
                  <option value="lead">Lead / Prospecto (lead)</option>
                  <option value="supplier">Proveedor (supplier)</option>
                  <option value="creditor">Acreedor (creditor)</option>
                  <option value="debtor">Deudor (debtor)</option>
                </select>
              </div>

              {/* Nombre y Nombre Comercial */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    {newContact.isperson ? 'Nombre completo *' : 'Razón Social *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newContact.name}
                    onChange={(e) => setNewContact({ ...newContact, name: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder={newContact.isperson ? "Nombre y apellidos" : "Nombre de la empresa S.L."}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    Nombre comercial
                  </label>
                  <input
                    type="text"
                    value={newContact.trade_name}
                    onChange={(e) => setNewContact({ ...newContact, trade_name: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder="Marca comercial o fantasía"
                  />
                </div>
              </div>

              {/* CIF / NIF y Email */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    NIF / CIF
                  </label>
                  <input
                    type="text"
                    value={newContact.code}
                    onChange={(e) => setNewContact({ ...newContact, code: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs uppercase text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder="Ej. B12345678 o 12345678Z"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    Email principal
                  </label>
                  <input
                    type="email"
                    value={newContact.email}
                    onChange={(e) => setNewContact({ ...newContact, email: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder="contacto@empresa.com"
                  />
                </div>
              </div>

              {/* Teléfonos */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    Móvil
                  </label>
                  <input
                    type="tel"
                    value={newContact.mobile}
                    onChange={(e) => setNewContact({ ...newContact, mobile: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder="612345678"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                    Teléfono fijo
                  </label>
                  <input
                    type="tel"
                    value={newContact.phone}
                    onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                    placeholder="912345678"
                  />
                </div>
              </div>

              <div className="pt-3 flex gap-3 border-t border-gray-100">
                <button
                  type="submit"
                  disabled={!newContact.name.trim()}
                  className="flex-1 bg-blue-600 text-white py-3 rounded-xl font-bold text-xs shadow-md hover:bg-blue-700 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <Check size={14} /> Guardar Contacto en Holded
                </button>
                <button
                  type="button"
                  onClick={() => setIsCreatingContact(false)}
                  className="px-5 bg-white border border-gray-200 text-gray-600 py-3 rounded-xl font-bold text-xs hover:bg-gray-50"
                >
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DETALLE DEL LEAD Y ACTIVIDADES */}
      {selectedLead && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-end">
          <div className="bg-white w-full sm:w-[500px] h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-300">
             <div className="px-6 py-5 border-b border-gray-100 flex justify-between items-start bg-gray-50/80">
               <div>
                 <h2 className="text-xl font-bold text-gray-800 leading-tight">{selectedLead.name || selectedLead.contactName}</h2>
                 <p className="text-xs text-blue-600 font-semibold mt-1">Socio: {selectedLead.contactName}</p>
               </div>
               <button onClick={() => setSelectedLead(null)} className="text-gray-400 hover:text-gray-600 p-2 rounded-full hover:bg-gray-200">
                 <X size={20} />
               </button>
             </div>
             
             <div className="flex-1 overflow-y-auto p-6 space-y-8 pb-32">
                {/* Detalles Card */}
                <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm space-y-4">
                  <div className="flex justify-between items-center">
                    <h3 className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Información General</h3>
                    <div className="flex items-center gap-3">
                      <button onClick={() => handleDeleteLead(selectedLead.id)} className="text-red-500 text-xs font-bold hover:underline flex items-center gap-1"><Trash2 size={12} /> Eliminar</button>
                      <button onClick={() => setIsEditingLead(!isEditingLead)} className="text-blue-600 text-xs font-bold hover:underline">
                        {isEditingLead ? 'Cerrar' : 'Editar'}
                      </button>
                    </div>
                  </div>
                  {isEditingLead ? (
                    <div className="space-y-3">
                        <input className="w-full border border-gray-200 rounded-lg p-2 text-sm" placeholder="Nombre" value={editLeadData.name} onChange={e => setEditLeadData({...editLeadData, name: e.target.value})} />
                        <div className="grid grid-cols-2 gap-3">
                          <label className="text-[10px] text-gray-400 font-bold uppercase">Importe (€)
                            <input className="mt-1 w-full border border-gray-200 rounded-lg p-2 text-sm text-gray-800 normal-case" type="number" step="0.01" value={editLeadData.value} onChange={e => setEditLeadData({...editLeadData, value: Number(e.target.value)})} />
                          </label>
                          <label className="text-[10px] text-gray-400 font-bold uppercase">Probabilidad %
                            <input className="mt-1 w-full border border-gray-200 rounded-lg p-2 text-sm text-gray-800 normal-case" type="number" min={0} max={100} value={editLeadData.probability} onChange={e => setEditLeadData({...editLeadData, probability: e.target.value})} placeholder="Según etapa" />
                          </label>
                          <label className="text-[10px] text-gray-400 font-bold uppercase">Cierre previsto
                            <input className="mt-1 w-full border border-gray-200 rounded-lg p-2 text-sm text-gray-800 normal-case" type="date" value={editLeadData.dueDate} onChange={e => setEditLeadData({...editLeadData, dueDate: e.target.value})} />
                          </label>
                          <label className="text-[10px] text-gray-400 font-bold uppercase">Responsable
                            <select className="mt-1 w-full border border-gray-200 rounded-lg p-2 text-sm text-gray-800 normal-case" value={editLeadData.ownerId} onChange={e => setEditLeadData({...editLeadData, ownerId: e.target.value})}>
                              <option value="">Sin asignar</option>
                              {(currentFunnelInfo?.members || []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}
                            </select>
                          </label>
                        </div>
                        <input className="w-full border border-gray-200 rounded-lg p-2 text-sm" placeholder="Etiquetas separadas por comas" value={editLeadData.tags} onChange={e => setEditLeadData({...editLeadData, tags: e.target.value})} />
                        <label className="flex items-center gap-2 text-xs font-semibold text-gray-600"><input type="checkbox" checked={editLeadData.hot} onChange={e => setEditLeadData({...editLeadData, hot: e.target.checked})} className="accent-orange-500" /> Oportunidad caliente 🔥</label>
                        <button onClick={handleSaveLeadEdit} className="w-full bg-blue-600 text-white rounded-lg py-2 text-sm font-bold">Guardar</button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-6">
                      <div>
                        <p className="text-[10px] text-gray-400 mb-1">Etapa</p>
                        <select
                          value={selectedLead.stageId}
                          onChange={e => handleUpdateStage(selectedLead.id, e.target.value)}
                          disabled={selectedLead.status !== 0}
                          className="text-sm font-bold text-gray-700 bg-gray-100 px-2 py-1 rounded max-w-full disabled:opacity-70"
                          title={selectedLead.status !== 0 ? 'Reabre la oportunidad para moverla de etapa' : 'Mover a otra etapa'}
                        >
                          {(currentFunnelInfo?.stages || []).map((st: any) => <option key={st.stageId} value={st.stageId}>{st.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-400 mb-1">Valoración</p>
                        <p className="text-sm font-bold text-green-600 bg-green-50 px-2 py-1 rounded inline-block">
                          €{selectedLead.value}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-400 mb-1">Responsable</p>
                        <p className="text-sm text-gray-700 font-semibold">{selectedLead.ownerName || 'Sin asignar'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-400 mb-1">Cierre previsto</p>
                        <p className="text-sm text-gray-700 font-semibold">{selectedLead.dueDate ? formatSafeDate(selectedLead.dueDate, 'd MMM yyyy', { locale: es }, '—') : '—'}</p>
                      </div>
                      {(selectedLead.probability != null || selectedLead.hot || selectedLead.isRotting || (selectedLead.tags || []).length > 0) && (
                        <div className="col-span-2 flex flex-wrap gap-1.5">
                          {selectedLead.probability != null && <span className="text-[11px] font-bold bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">{selectedLead.probability}% prob.</span>}
                          {selectedLead.hot && <span className="text-[11px] font-bold bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full">🔥 Caliente</span>}
                          {selectedLead.isRotting && <span className="text-[11px] font-bold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full">⏳ Estancada</span>}
                          {(selectedLead.tags || []).map((t: string) => <span key={t} className="text-[11px] font-medium bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">#{t}</span>)}
                        </div>
                      )}
                      {selectedLead.status === 2 && (selectedLead.lostReasonId || selectedLead.lostNote) && (
                        <div className="col-span-2 text-xs bg-red-50 border border-red-100 text-red-700 rounded-lg px-3 py-2">
                          <b>Motivo de pérdida:</b> {(currentFunnelInfo?.lostReasons || []).find((r: any) => r.id === selectedLead.lostReasonId)?.label?.replace(/^sys-/, '') || '—'}
                          {selectedLead.lostNote ? ` · ${selectedLead.lostNote}` : ''}
                        </div>
                      )}
                      <div className="col-span-2 pt-3 mt-1 border-t border-gray-100 flex gap-3">
                        {selectedLead.status === 1 ? (
                          <div className="flex-1 bg-green-100 text-green-700 font-bold py-2 rounded-lg text-center text-sm flex items-center justify-center border border-green-200 shadow-sm transition-all animate-in zoom-in-95">
                            🏆 ¡Ganada!
                          </div>
                        ) : (
                          <button 
                            onClick={() => handleUpdateLeadStatus(1)} 
                            disabled={statusUpdating !== null}
                            className={cn(
                              "flex-1 bg-green-500 hover:bg-green-600 text-white font-bold py-2 rounded-lg transition-all shadow-sm text-sm active:scale-95 disabled:opacity-50",
                              statusUpdating === 1 && "animate-pulse"
                            )}
                          >
                            {statusUpdating === 1 ? 'Actualizando...' : 'Ganada'}
                          </button>
                        )}
                        {selectedLead.status === 2 || selectedLead.status === -1 ? (
                          <div className="flex-1 bg-red-100 text-red-700 font-bold py-2 rounded-lg text-center text-sm flex items-center justify-center border border-red-200 shadow-sm transition-all animate-in zoom-in-95">
                            🚫 Perdida
                          </div>
                        ) : (
                          <button 
                            onClick={() => handleUpdateLeadStatus(2)} 
                            disabled={statusUpdating !== null}
                            className={cn(
                              "flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-2 rounded-lg transition-all shadow-sm text-sm active:scale-95 disabled:opacity-50",
                              statusUpdating === 2 && "animate-pulse"
                            )}
                          >
                            {statusUpdating === 2 ? 'Actualizando...' : 'Perdida'}
                          </button>
                        )}
                        {(selectedLead.status === 1 || selectedLead.status === 2 || selectedLead.status === -1) && (
                          <button 
                            onClick={() => handleUpdateLeadStatus(0)} 
                            disabled={statusUpdating !== null}
                            className="bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold py-2 px-4 rounded-lg transition-all shadow-sm text-sm active:scale-95 disabled:opacity-50"
                          >
                            {statusUpdating === 0 ? '...' : 'Reabrir'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Actividades Section */}
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                     <h3 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                        <List size={18} className="text-blue-500" />
                        Actividades
                     </h3>
                     <button onClick={() => setIsAddingActivity(true)} className="flex items-center gap-1 text-[11px] font-bold text-blue-600 bg-blue-50 px-3 py-1.5 rounded-full hover:bg-blue-100 transition-colors">
                        <Plus size={14} /> Nueva
                     </button>
                  </div>

                  {isAddingActivity && (
                    <form onSubmit={handleCreateActivity} className="bg-gray-50 border border-gray-200 rounded-2xl p-5 space-y-5 animate-in slide-in-from-top-4 duration-300">
                      <input 
                        type="text" required placeholder="Título de la actividad..."
                        value={newActivity.title} onChange={e => setNewActivity({...newActivity, title: e.target.value})}
                        className="w-full text-base font-semibold bg-transparent border-b border-gray-200 py-1 focus:border-blue-500 outline-none placeholder:text-gray-400"
                      />
                      
                      <div className="flex flex-wrap gap-2.5">
                        {ACTIVITY_TYPES.map((type) => (
                          <button
                            key={type.id} type="button"
                            onClick={() => setNewActivity({...newActivity, type: type.id})}
                            className={cn(
                              "flex flex-col items-center justify-center w-[68px] h-[68px] rounded-2xl transition-all border shadow-sm",
                              newActivity.type === type.id 
                                ? "bg-blue-600 text-white border-blue-600 scale-105" 
                                : "bg-white text-gray-400 border-gray-100 hover:bg-gray-50"
                            )}
                          >
                            <type.icon size={20} className={newActivity.type === type.id ? 'text-white' : 'text-gray-400'} />
                            <span className="text-[9px] mt-1.5 font-bold uppercase tracking-tighter">{type.name}</span>
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div className="bg-white border border-gray-100 rounded-xl p-3 flex items-center gap-3">
                           <Calendar size={18} className="text-gray-400" />
                           <input type="date" value={newActivity.date} onChange={e => setNewActivity({...newActivity, date: e.target.value})} className="text-sm font-semibold border-none bg-transparent focus:ring-0 p-0 flex-1" />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                           <div className="bg-white border border-gray-100 rounded-xl p-3 flex items-center gap-2">
                             <Clock size={16} className="text-gray-400" />
                             <span className="text-[10px] text-gray-400 font-bold uppercase">De</span>
                             <input type="time" value={newActivity.startTime} onChange={e => setNewActivity({...newActivity, startTime: e.target.value})} className="text-sm font-semibold border-none bg-transparent focus:ring-0 p-0 flex-1" />
                           </div>
                           <div className="bg-white border border-gray-100 rounded-xl p-3 flex items-center gap-2">
                             <Clock size={16} className="text-gray-400" />
                             <span className="text-[10px] text-gray-400 font-bold uppercase">A</span>
                             <input type="time" value={newActivity.endTime} onChange={e => setNewActivity({...newActivity, endTime: e.target.value})} className="text-sm font-semibold border-none bg-transparent focus:ring-0 p-0 flex-1" />
                           </div>
                        </div>
                      </div>

                      <textarea 
                        placeholder="Añadir notas internas..."
                        value={newActivity.notes} onChange={e => setNewActivity({...newActivity, notes: e.target.value})}
                        className="w-full text-sm bg-white border border-gray-100 rounded-xl p-4 min-h-[100px] outline-none focus:border-blue-500 transition-all resize-none shadow-inner"
                      />

                      <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-gray-100">
                        <input type="checkbox" id="comp" checked={newActivity.completed} onChange={e => setNewActivity({...newActivity, completed: e.target.checked})} className="w-5 h-5 rounded-lg border-gray-200 text-blue-600 focus:ring-blue-500" />
                        <label htmlFor="comp" className="text-sm font-bold text-gray-600">Marcar como completada</label>
                      </div>

                      <div className="flex gap-3">
                        <button type="submit" className="flex-1 bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm shadow-xl hover:bg-blue-700 transition-all">Crear Actividad</button>
                        <button type="button" onClick={() => setIsAddingActivity(false)} className="px-6 bg-white border border-gray-200 text-gray-500 py-3.5 rounded-xl font-bold text-sm hover:bg-gray-50">Cancelar</button>
                      </div>
                    </form>
                  )}

                  <div className="space-y-3">
                    {loadingActivities ? (
                      <div className="text-center py-8 text-gray-400 text-xs animate-pulse">Sincronizando historial...</div>
                    ) : activities.length > 0 ? (
                      activities.map((act: any) => {
                        const mapHoldedKindToLocal = (kind: string) => {
                          const map: Record<string, string> = { call: 'llamada', meeting: 'reunion', email: 'email', flight: 'vuelo', lunch: 'comida', task: 'tarea', note: 'nota', dinner: 'comida' };
                          return map[kind] || kind;
                        };
                        const typeInfo = ACTIVITY_TYPES.find(t => t.id === mapHoldedKindToLocal(act.kind || act.type)) || ACTIVITY_TYPES[0];
                        const actName = act.name || act.title || 'Actividad sin título';
                        const actNotes = act.desc || act.notes;
                        const actDate = act.startDate || act.date;
                        const isCompleted = act.status === 1 || act.completed;

                        return (
                          <div key={act.id} className="p-4 bg-white border border-gray-50 rounded-2xl flex gap-4 hover:shadow-lg transition-all group">
                             <div className={cn("w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-sm transition-transform group-hover:scale-110", typeInfo.color)}>
                               <typeInfo.icon size={20} className="text-white" />
                             </div>
                             <div className="flex-1 min-w-0">
                               <div className="flex justify-between items-start">
                                 <h4 className="text-sm font-bold text-gray-800 truncate">{actName}</h4>
                                 {isCompleted && <div className="bg-green-100 p-1 rounded-full"><Check size={12} className="text-green-600" /></div>}
                               </div>
                               <p className="text-[10px] font-bold text-gray-400 mt-1 uppercase tracking-wider">
                                 {typeInfo.name} {actDate ? `• ${formatSafeDate(actDate, 'd MMM yyyy, HH:mm', { locale: es })}` : ''}
                               </p>
                               {actNotes && (
                                 <p className="text-xs text-gray-500 mt-2 line-clamp-3 leading-relaxed border-l-2 border-gray-100 pl-3 italic">
                                   {actNotes}
                                 </p>
                               )}
                             </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="text-center py-12 bg-gray-50/50 rounded-3xl border border-dashed border-gray-200">
                        <FileText size={40} className="mx-auto text-gray-200 mb-3" />
                        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Sin actividad reciente</p>
                      </div>
                    )}
                  </div>
                </div>
             </div>
          </div>
        </div>
      )}
      {/* MODAL DIRECTORIO COMPLETO DE CONTACTOS (HOLDED V2 SEARCH) */}
      {loseTarget && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[60] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-3">
            <h3 className="font-bold text-gray-800">Marcar como perdida</h3>
            <p className="text-xs text-gray-500 truncate">{loseTarget.name}</p>
            <select value={loseForm.reasonId} onChange={e => setLoseForm({ ...loseForm, reasonId: e.target.value })} className="w-full border border-gray-200 rounded-lg p-2 text-sm">
              <option value="">Motivo (opcional)</option>
              {(funnels.find(f => f.id === loseTarget.funnelId)?.lostReasons || []).map((r: any) => (
                <option key={r.id} value={r.id}>{String(r.label).replace(/^sys-/, '')}</option>
              ))}
            </select>
            <textarea value={loseForm.note} onChange={e => setLoseForm({ ...loseForm, note: e.target.value })} rows={3} placeholder="Comentario (opcional)" className="w-full border border-gray-200 rounded-lg p-2 text-sm" />
            <div className="flex gap-2">
              <button onClick={handleConfirmLose} disabled={statusUpdating !== null} className="flex-1 bg-red-600 text-white rounded-lg py-2 text-sm font-bold disabled:opacity-50">{statusUpdating === 2 ? 'Guardando…' : 'Marcar perdida'}</button>
              <button onClick={() => setLoseTarget(null)} className="px-4 border border-gray-200 rounded-lg text-sm font-bold text-gray-600">Cancelar</button>
            </div>
          </div>
        </div>
      )}

      <FunnelManagerModal
        isOpen={isFunnelManagerOpen}
        onClose={() => setIsFunnelManagerOpen(false)}
        funnels={funnels}
        onChanged={async (selectId) => {
          await loadData();
          if (selectId) setSelectedFunnel(selectId);
          else if (!funnels.some(f => f.id === selectedFunnel)) setSelectedFunnel('');
        }}
      />

      <ContactsDirectoryModal
        isOpen={isContactsDirectoryOpen}
        onClose={() => setIsContactsDirectoryOpen(false)}
        onSelectContactForLead={(contact) => {
          setNewLead(prev => ({
            ...prev,
            contactId: contact.id,
            contactName: contact.name,
            contactIsPerson: Boolean(contact.isPerson ?? contact.is_person)
          }));
          setContactSearch(contact.name);
          setIsCreating(true);
        }}
        onContactCreated={(contact) => {
          setContacts(prev => [contact, ...prev]);
          setSearchedContacts(prev => [contact, ...prev]);
        }}
      />
    </div>
  );
}
