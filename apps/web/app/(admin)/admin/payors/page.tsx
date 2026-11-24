'use client';

import { useState, useEffect } from 'react';
import styles from './page.module.css';
import {
  getPayors,
  getPayorSummaryStats,
  recordPayorRentalPayment,
  updatePayor,
  updateDeceasedGraveAndRelationship,
  createPayor,
  deletePayor,
  linkExistingDeceasedToPayor,
  createNewDeceasedUnderPayor,
  unlinkDeceasedFromPayor,
  getAllDeceasedForSelection,
  getAllDeceasedPersonsMonitoring,
  type PayorRecordItem,
  type DeceasedRelativeItem,
} from '../../../actions/payors';
import { sendSmsNotification } from '../../../actions/sms';

export default function PayorsPage() {
  const [payors, setPayors] = useState<PayorRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('name');

  // Top View Switcher (Payor Accounts vs All Deceased Relatives)
  const [activeViewTab, setActiveViewTab] = useState<'payors' | 'deceased'>('payors');
  const [allDeceasedList, setAllDeceasedList] = useState<DeceasedRelativeItem[]>([]);
  const [deceasedFilter, setDeceasedFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');

  const [stats, setStats] = useState({
    totalPayors: 0,
    totalDeceasedPersons: 0,
    totalDeceasedUnderPayors: 0,
    assignedDeceasedCount: 0,
    unassignedDeceasedCount: 0,
    overduePayorsCount: 0,
    totalOutstandingRentalBalances: 0,
    totalRentalCollected: 0,
  });

  // Modal 1: Deceased Relatives Breakdown Modal
  const [selectedPayor, setSelectedPayor] = useState<PayorRecordItem | null>(null);
  const [showRelativesModal, setShowRelativesModal] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<'relatives' | 'history'>('relatives');

  // Modal 2: Record Payment Modal
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentTargetPayor, setPaymentTargetPayor] = useState<PayorRecordItem | null>(null);
  const [paymentTargetDeceased, setPaymentTargetDeceased] = useState<DeceasedRelativeItem | null>(null);
  const [payFormOR, setPayFormOR] = useState('');
  const [payFormAmount, setPayFormAmount] = useState('');
  const [payFormYear, setPayFormYear] = useState(new Date().getFullYear());
  const [payFormYearsCovered, setPayFormYearsCovered] = useState(1);
  const [payFormDate, setPayFormDate] = useState(new Date().toISOString().split('T')[0]);
  const [payFormMethod, setPayFormMethod] = useState('Cash');
  const [payFormRemarks, setPayFormRemarks] = useState('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  // Modal 3: SMS Reminder Modal
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [smsPayor, setSmsPayor] = useState<PayorRecordItem | null>(null);
  const [smsMessage, setSmsMessage] = useState('');
  const [isSendingSms, setIsSendingSms] = useState(false);

  // Modal 4: Edit Grave / Relationship Modal
  const [showEditGraveModal, setShowEditGraveModal] = useState(false);
  const [editDeceased, setEditDeceased] = useState<DeceasedRelativeItem | null>(null);
  const [editGraveLoc, setEditGraveLoc] = useState('');
  const [editRel, setEditRel] = useState('');
  const [editRate, setEditRate] = useState(500);

  // Modal 5: Add New Payor Modal
  const [showAddPayorModal, setShowAddPayorModal] = useState(false);
  const [newPayorName, setNewPayorName] = useState('');
  const [newPayorContact, setNewPayorContact] = useState('');
  const [newPayorAddress, setNewPayorAddress] = useState('');
  const [newPayorEmail, setNewPayorEmail] = useState('');
  const [newPayorNotes, setNewPayorNotes] = useState('');
  const [isSubmittingPayor, setIsSubmittingPayor] = useState(false);

  // Modal 6: Edit Payor Details Modal
  const [showEditPayorModal, setShowEditPayorModal] = useState(false);
  const [editPayorTarget, setEditPayorTarget] = useState<PayorRecordItem | null>(null);
  const [editPayorContact, setEditPayorContact] = useState('');
  const [editPayorAddress, setEditPayorAddress] = useState('');
  const [editPayorEmail, setEditPayorEmail] = useState('');
  const [editPayorNotes, setEditPayorNotes] = useState('');
  const [isUpdatingPayor, setIsUpdatingPayor] = useState(false);

  // Modal 7: Link / Add Deceased Relative Modal
  const [showLinkDeceasedModal, setShowLinkDeceasedModal] = useState(false);
  const [linkTargetPayor, setLinkTargetPayor] = useState<PayorRecordItem | null>(null);
  const [linkMode, setLinkMode] = useState<'existing' | 'new'>('existing');
  const [availableDeceasedList, setAvailableDeceasedList] = useState<any[]>([]);
  const [selectedDeceasedId, setSelectedDeceasedId] = useState('');
  const [linkRelationship, setLinkRelationship] = useState('Relative');
  const [linkGraveLocation, setLinkGraveLocation] = useState('');
  const [linkAnnualRate, setLinkAnnualRate] = useState(500);
  const [linkLastPaymentYear, setLinkLastPaymentYear] = useState(new Date().getFullYear());

  // Fields for registering new deceased directly under payor:
  const [newDeceasedName, setNewDeceasedName] = useState('');
  const [newDeceasedBirth, setNewDeceasedBirth] = useState('');
  const [newDeceasedDeath, setNewDeceasedDeath] = useState(new Date().toISOString().split('T')[0]);
  const [newDeceasedRemarks, setNewDeceasedRemarks] = useState('');
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);

  // Modal 8: Quick Assign / Change Payor Modal
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignTargetDeceased, setAssignTargetDeceased] = useState<DeceasedRelativeItem | null>(null);
  const [assignSelectedPayorId, setAssignSelectedPayorId] = useState('');
  const [assignRelationship, setAssignRelationship] = useState('Relative');
  const [assignGraveLoc, setAssignGraveLoc] = useState('');
  const [isSubmittingAssign, setIsSubmittingAssign] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const q = sp.get('search');
      if (q) setSearchQuery(q);
    }
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, sRes, dRes] = await Promise.all([
        getPayors(),
        getPayorSummaryStats(),
        getAllDeceasedPersonsMonitoring(),
      ]);

      if (pRes.success && pRes.payors) {
        setPayors(pRes.payors);
      }
      if (sRes.success && sRes.stats) {
        setStats(sRes.stats as any);
      }
      if (dRes.success && dRes.items) {
        setAllDeceasedList(dRes.items);
      }
    } catch (err) {
      console.error('Failed to load payor records:', err);
    } finally {
      setLoading(false);
    }
  };

  // ── Filter and sort deceased list ──
  const filteredDeceasedList = allDeceasedList
    .filter(d => {
      if (deceasedFilter === 'assigned' && !d.payorId) return false;
      if (deceasedFilter === 'unassigned' && d.payorId) return false;
      if (statusFilter !== 'all') {
        const sf = statusFilter.toLowerCase();
        const ps = (d.paymentStatus || '').toLowerCase();
        if (sf === 'unpaid' || sf === 'overdue') {
          if (ps !== 'unpaid' && ps !== 'overdue') return false;
        } else if (sf === 'partially paid' || sf === 'partial') {
          if (ps !== 'partially paid' && ps !== 'partial') return false;
        } else if (sf === 'paid') {
          if (ps !== 'paid') return false;
        }
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = d.name.toLowerCase().includes(q);
        const matchRef = d.ref.toLowerCase().includes(q);
        const matchPayor = (d.payorName || '').toLowerCase().includes(q);
        const matchGrave = d.graveLocation.toLowerCase().includes(q);
        return matchName || matchRef || matchPayor || matchGrave;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'balance') return b.outstandingBalance - a.outstandingBalance;
      if (sortBy === 'unpaidYears') return b.unpaidYearsCount - a.unpaidYearsCount;
      return 0;
    });

  const openAssignModal = (d: DeceasedRelativeItem) => {
    setAssignTargetDeceased(d);
    setAssignSelectedPayorId(d.payorId || (payors[0]?.id || ''));
    setAssignRelationship(d.relationship || 'Relative');
    setAssignGraveLoc(d.graveLocation || '');
    setShowAssignModal(true);
  };

  const handleSaveAssignment = async () => {
    if (!assignTargetDeceased) return;
    if (!assignSelectedPayorId) {
      alert('Please select a payor to assign.');
      return;
    }
    setIsSubmittingAssign(true);
    try {
      const res = await linkExistingDeceasedToPayor({
        payorId: assignSelectedPayorId,
        deceasedRecordId: assignTargetDeceased.id,
        relationship: assignRelationship,
        graveLocation: assignGraveLoc,
      });

      if (res.success) {
        alert(`✅ "${assignTargetDeceased.name}" assigned successfully!`);
        setShowAssignModal(false);
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to assign payor.'}`);
      }
    } catch (err: any) {
      alert(`Error assigning: ${err?.message || 'Server error'}`);
    } finally {
      setIsSubmittingAssign(false);
    }
  };

  // ── Filter and sort payors ──
  const filteredPayors = payors
    .filter(p => {
      if (statusFilter !== 'all' && p.paymentStatus.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = p.name.toLowerCase().includes(q);
        const matchContact = p.contactNo.toLowerCase().includes(q);
        const matchAddress = p.address.toLowerCase().includes(q);
        const matchDeceased = p.deceasedList.some(
          d => d.name.toLowerCase().includes(q) || d.graveLocation.toLowerCase().includes(q)
        );
        return matchName || matchContact || matchAddress || matchDeceased;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'deceasedCount') return b.deceasedCount - a.deceasedCount;
      if (sortBy === 'balance') return b.totalOutstandingBalance - a.totalOutstandingBalance;
      if (sortBy === 'unpaidYears') return b.totalUnpaidYears - a.totalUnpaidYears;
      return 0;
    });

  // ── Open Modals ──
  const openRelativesModal = (p: PayorRecordItem, tab: 'relatives' | 'history' = 'relatives') => {
    setSelectedPayor(p);
    setActiveModalTab(tab);
    setShowRelativesModal(true);
  };

  const openPaymentModal = (p: PayorRecordItem, d?: DeceasedRelativeItem) => {
    setPaymentTargetPayor(p);
    const target = d || p.deceasedList[0] || null;
    setPaymentTargetDeceased(target);

    const defaultAmount = target ? target.annualRentalRate : 500;
    setPayFormAmount(defaultAmount.toString());
    setPayFormYear(new Date().getFullYear());
    setPayFormYearsCovered(1);
    setPayFormOR('');
    setPayFormRemarks('');
    setPayFormDate(new Date().toISOString().split('T')[0]);
    setShowPaymentModal(true);
  };

  const handleDeceasedSelectInPayment = (deceasedId: string) => {
    if (!paymentTargetPayor) return;
    const found = paymentTargetPayor.deceasedList.find(d => d.id === deceasedId) || null;
    setPaymentTargetDeceased(found);
    if (found) {
      setPayFormAmount(found.annualRentalRate.toString());
    }
  };

  const handleYearsCoveredChange = (years: number) => {
    setPayFormYearsCovered(years);
    const rate = paymentTargetDeceased ? paymentTargetDeceased.annualRentalRate : 500;
    setPayFormAmount((years * rate).toString());
  };

  const handleSavePayment = async () => {
    if (!paymentTargetPayor || !paymentTargetDeceased) {
      alert('Please select a payor and deceased relative.');
      return;
    }
    if (!payFormOR.trim()) {
      alert('Please provide an Official Receipt (OR) Number.');
      return;
    }
    const amt = parseFloat(payFormAmount);
    if (isNaN(amt) || amt <= 0) {
      alert('Please enter a valid payment amount.');
      return;
    }

    setIsSubmittingPayment(true);
    try {
      const res = await recordPayorRentalPayment({
        payorId: paymentTargetPayor.id,
        deceasedRecordId: paymentTargetDeceased.id,
        orNo: payFormOR.trim(),
        amountPaid: amt,
        yearPaid: payFormYear,
        yearsCovered: payFormYearsCovered,
        paymentDate: payFormDate,
        method: payFormMethod,
        remarks: payFormRemarks.trim(),
      });

      if (res.success) {
        alert(`✅ Payment of ₱${amt.toLocaleString()} recorded successfully for ${paymentTargetDeceased.name}!`);
        setShowPaymentModal(false);
        setShowRelativesModal(false);
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to record payment.'}`);
      }
    } catch (err: any) {
      alert(`Error saving payment: ${err?.message || 'Server error'}`);
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const openSmsModal = (p: PayorRecordItem) => {
    setSmsPayor(p);
    const deceasedNames = p.deceasedList.map(d => d.name).join(', ');
    const msg = `Good day, ${p.name}. Friendly reminder from Municipality of Jasaan Cemetery Office regarding cemetery rental payment for (${deceasedNames}). Outstanding balance: ₱${p.totalOutstandingBalance.toLocaleString()}. Please settle at your earliest convenience. Thank you.`;
    setSmsMessage(msg);
    setShowSmsModal(true);
  };

  const handleSendSms = async () => {
    if (!smsPayor) return;
    if (!smsPayor.contactNo || smsPayor.contactNo === '—' || smsPayor.contactNo === 'N/A') {
      alert('This payor does not have a registered contact number.');
      return;
    }

    setIsSendingSms(true);
    try {
      const res = await sendSmsNotification({
        recipient: smsPayor.contactNo,
        recipientName: smsPayor.name,
        message: smsMessage,
        type: 'PAYMENT_REMINDER',
        sentBy: 'Admin Superuser',
      });

      if (res.success) {
        alert(`✅ SMS reminder sent to ${smsPayor.name} (${smsPayor.contactNo}) via Semaphore!`);
        setShowSmsModal(false);
      } else {
        alert(`Warning: ${res.error || 'Failed to send SMS.'}`);
      }
    } catch (err: any) {
      alert(`Error sending SMS: ${err?.message || 'Server error'}`);
    } finally {
      setIsSendingSms(false);
    }
  };

  const openEditGrave = (d: DeceasedRelativeItem) => {
    setEditDeceased(d);
    setEditGraveLoc(d.graveLocation);
    setEditRel(d.relationship);
    setEditRate(d.annualRentalRate || 500);
    setShowEditGraveModal(true);
  };

  const handleSaveGraveEdit = async () => {
    if (!editDeceased) return;
    try {
      const res = await updateDeceasedGraveAndRelationship(editDeceased.id, {
        graveLocation: editGraveLoc,
        relationship: editRel,
        annualRentalRate: editRate,
      });

      if (res.success) {
        alert('✅ Grave and relationship updated successfully!');
        setShowEditGraveModal(false);
        await loadData();
        if (selectedPayor) {
          // Update selectedPayor view
          const updatedP = payors.find(p => p.id === selectedPayor.id);
          if (updatedP) setSelectedPayor(updatedP);
        }
      } else {
        alert(`Error: ${res.error || 'Failed to update.'}`);
      }
    } catch (err: any) {
      alert(`Error updating: ${err?.message}`);
    }
  };

  const handleCreatePayor = async () => {
    if (!newPayorName.trim()) {
      alert('Payor full name is required.');
      return;
    }
    setIsSubmittingPayor(true);
    try {
      const res = await createPayor({
        name: newPayorName.trim(),
        contactNo: newPayorContact.trim() || undefined,
        address: newPayorAddress.trim() || undefined,
        email: newPayorEmail.trim() || undefined,
        notes: newPayorNotes.trim() || undefined,
      });

      if (res.success) {
        alert(`✅ Payor "${newPayorName}" created successfully!`);
        setShowAddPayorModal(false);
        setNewPayorName('');
        setNewPayorContact('');
        setNewPayorAddress('');
        setNewPayorEmail('');
        setNewPayorNotes('');
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to create payor.'}`);
      }
    } catch (err: any) {
      alert(`Error creating payor: ${err?.message || 'Server error'}`);
    } finally {
      setIsSubmittingPayor(false);
    }
  };

  const openEditPayorModal = (p: PayorRecordItem) => {
    setEditPayorTarget(p);
    setEditPayorContact(p.contactNo !== '—' ? p.contactNo : '');
    setEditPayorAddress(p.address !== '—' ? p.address : '');
    setEditPayorEmail(p.email || '');
    setEditPayorNotes(p.notes || '');
    setShowEditPayorModal(true);
  };

  const handleUpdatePayorSubmit = async () => {
    if (!editPayorTarget) return;
    setIsUpdatingPayor(true);
    try {
      const res = await updatePayor(editPayorTarget.id, {
        contactNo: editPayorContact,
        address: editPayorAddress,
        email: editPayorEmail,
        notes: editPayorNotes,
      });

      if (res.success) {
        alert(`✅ Payor "${editPayorTarget.name}" details updated successfully!`);
        setShowEditPayorModal(false);
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to update payor.'}`);
      }
    } catch (err: any) {
      alert(`Error updating payor: ${err?.message || 'Server error'}`);
    } finally {
      setIsUpdatingPayor(false);
    }
  };

  const handleDeletePayor = async (payorId: string, payorName: string) => {
    if (!confirm(`Are you sure you want to delete payor "${payorName}"? Deceased records under this payor will become unassigned.`)) {
      return;
    }
    try {
      const res = await deletePayor(payorId);
      if (res.success) {
        alert(`✅ Payor "${payorName}" deleted.`);
        setShowRelativesModal(false);
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to delete payor.'}`);
      }
    } catch (err: any) {
      alert(`Error deleting payor: ${err?.message || 'Server error'}`);
    }
  };

  const openLinkDeceasedModal = async (p: PayorRecordItem) => {
    setLinkTargetPayor(p);
    setLinkMode('existing');
    setSelectedDeceasedId('');
    setLinkRelationship('Relative');
    setLinkGraveLocation('');
    setLinkAnnualRate(500);
    setLinkLastPaymentYear(new Date().getFullYear());
    setNewDeceasedName('');
    setNewDeceasedBirth('');
    setNewDeceasedDeath(new Date().toISOString().split('T')[0]);
    setNewDeceasedRemarks('');

    setShowLinkDeceasedModal(true);

    try {
      const res = await getAllDeceasedForSelection();
      if (res.success && res.records) {
        setAvailableDeceasedList(res.records);
      }
    } catch (err) {
      console.error('Failed to load deceased list for selection:', err);
    }
  };

  const handleLinkDeceasedSubmit = async () => {
    if (!linkTargetPayor) return;
    setIsSubmittingLink(true);
    try {
      if (linkMode === 'existing') {
        if (!selectedDeceasedId) {
          alert('Please select a deceased person from the list.');
          setIsSubmittingLink(false);
          return;
        }

        const res = await linkExistingDeceasedToPayor({
          payorId: linkTargetPayor.id,
          deceasedRecordId: selectedDeceasedId,
          relationship: linkRelationship,
          graveLocation: linkGraveLocation || undefined,
          annualRentalRate: linkAnnualRate,
          lastPaymentYear: linkLastPaymentYear,
        });

        if (res.success) {
          alert(`✅ Deceased relative linked to payor "${linkTargetPayor.name}" successfully!`);
          setShowLinkDeceasedModal(false);
          await loadData();
          if (selectedPayor && selectedPayor.id === linkTargetPayor.id) {
            const fresh = await getPayors();
            const updated = fresh.payors?.find(x => x.id === selectedPayor.id);
            if (updated) setSelectedPayor(updated);
          }
        } else {
          alert(`Error: ${res.error || 'Failed to link deceased record.'}`);
        }
      } else {
        // Register brand new deceased under payor
        if (!newDeceasedName.trim()) {
          alert('Please enter the name of the deceased person.');
          setIsSubmittingLink(false);
          return;
        }

        const res = await createNewDeceasedUnderPayor({
          payorId: linkTargetPayor.id,
          name: newDeceasedName.trim(),
          relationship: linkRelationship,
          graveLocation: linkGraveLocation || 'Unassigned Plot',
          birthDate: newDeceasedBirth || undefined,
          deathDate: newDeceasedDeath || undefined,
          annualRentalRate: linkAnnualRate,
          lastPaymentYear: linkLastPaymentYear,
          remarks: newDeceasedRemarks || undefined,
        });

        if (res.success) {
          alert(`✅ New deceased person "${newDeceasedName}" registered and linked to "${linkTargetPayor.name}"!`);
          setShowLinkDeceasedModal(false);
          await loadData();
          if (selectedPayor && selectedPayor.id === linkTargetPayor.id) {
            const fresh = await getPayors();
            const updated = fresh.payors?.find(x => x.id === selectedPayor.id);
            if (updated) setSelectedPayor(updated);
          }
        } else {
          alert(`Error: ${res.error || 'Failed to create deceased relative.'}`);
        }
      }
    } catch (err: any) {
      alert(`Error saving relative: ${err?.message || 'Server error'}`);
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleUnlinkDeceased = async (deceasedId: string, deceasedName: string) => {
    if (!confirm(`Are you sure you want to unlink "${deceasedName}" from this payor? The deceased record will remain in the cemetery inventory but will not have an assigned payor.`)) {
      return;
    }

    try {
      const res = await unlinkDeceasedFromPayor(deceasedId);
      if (res.success) {
        alert(`✅ "${deceasedName}" unlinked.`);
        await loadData();
        if (selectedPayor) {
          const fresh = await getPayors();
          const updated = fresh.payors?.find(x => x.id === selectedPayor.id);
          if (updated) setSelectedPayor(updated);
        }
      } else {
        alert(`Error: ${res.error || 'Failed to unlink relative.'}`);
      }
    } catch (err: any) {
      alert(`Error unlinking relative: ${err?.message || 'Server error'}`);
    }
  };

  const exportCSV = () => {
    const headers = [
      'PAYOR NAME',
      'CONTACT NO',
      'ADDRESS',
      'DECEASED COUNT',
      'DECEASED NAMES',
      'GRAVE LOCATIONS',
      'LAST PAYMENT YEAR',
      'UNPAID YEARS',
      'OUTSTANDING BALANCE',
      'STATUS',
    ];

    const rows = filteredPayors.map(p => [
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.contactNo}"`,
      `"${p.address.replace(/"/g, '""')}"`,
      p.deceasedCount,
      `"${p.deceasedList.map(d => d.name).join('; ')}"`,
      `"${p.deceasedList.map(d => `${d.name}: ${d.graveLocation}`).join('; ')}"`,
      p.latestPaymentYear,
      `"${p.totalUnpaidYears > 0 ? `${p.totalUnpaidYears} yrs (${p.deceasedList.map(d => d.unpaidYearsRange).join(', ')})` : 'Fully Paid'}"`,
      p.totalOutstandingBalance,
      p.paymentStatus,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Payor_Rental_Report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className={styles.container}>
      {/* ── Page Header ── */}
      <div className={styles.header}>
        <div className={styles.titleArea}>
          <h2>Payor Management & Rental Monitoring</h2>
          <p>Monitor each payor&apos;s payment responsibilities, deceased relatives, and outstanding cemetery rental fees.</p>
        </div>
        <div className={styles.headerActions}>
          <button className={styles.btnAddPayor} onClick={() => setShowAddPayorModal(true)} title="Add a new Payor">
            ➕ Add Payor
          </button>
          <button className={styles.btnSecondary} onClick={exportCSV} title="Export CSV Report">
            📥 Export Report (CSV)
          </button>
          <button className={styles.btnPrimary} onClick={loadData} title="Refresh records">
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* ── Summary Stats Cards (Requirement 5) ── */}
      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel}>Total Payors</span>
            <span className={styles.statIcon}>👥</span>
          </div>
          <div className={styles.statValue}>{loading ? '…' : stats.totalPayors}</div>
          <div className={styles.statSub}>Active registered payors</div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel}>Total Deceased Persons</span>
            <span className={styles.statIcon}>⚰️</span>
          </div>
          <div className={styles.statValue}>
            {loading ? '…' : (stats.totalDeceasedPersons || stats.totalDeceasedUnderPayors)}
          </div>
          <div className={styles.statSub}>
            {stats.assignedDeceasedCount || stats.totalDeceasedUnderPayors} Assigned · {stats.unassignedDeceasedCount || 0} Unassigned
          </div>
        </div>

        <div className={`${styles.statCard} ${styles.statCardOverdue}`}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel} style={{ color: '#fca5a5' }}>Unpaid Payors</span>
            <span className={styles.statIcon}>⚠️</span>
          </div>
          <div className={styles.statValue}>{loading ? '…' : stats.overduePayorsCount}</div>
          <div className={styles.statSub} style={{ color: '#f87171' }}>Payors with unpaid rental years</div>
        </div>

        <div className={`${styles.statCard} ${styles.statCardBalance}`}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel} style={{ color: '#fde68a' }}>Total Unpaid Rental Fees</span>
            <span className={styles.statIcon}>💰</span>
          </div>
          <div className={styles.statValue}>
            {loading ? '…' : `₱${stats.totalOutstandingRentalBalances.toLocaleString()}`}
          </div>
          <div className={styles.statSub} style={{ color: '#fbbf24' }}>Total accumulated rental balance</div>
        </div>
      </div>

      {/* ── Unassigned Deceased Records Alert Banner (Requirement 4) ── */}
      {stats.unassignedDeceasedCount > 0 && (
        <div className={styles.alertBanner}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '1.25rem' }}>⚠️</span>
            <div>
              <strong>Action Required:</strong> There are <strong>{stats.unassignedDeceasedCount} deceased persons</strong> in cemetery records with no assigned payor.
            </div>
          </div>
          <button
            type="button"
            className={styles.btnBannerAction}
            onClick={() => {
              setActiveViewTab('deceased');
              setDeceasedFilter('unassigned');
            }}
          >
            View & Assign Payors →
          </button>
        </div>
      )}

      {/* ── View Switcher Tabs ── */}
      <div className={styles.viewTabs}>
        <button
          type="button"
          className={`${styles.viewTab} ${activeViewTab === 'payors' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveViewTab('payors')}
        >
          👥 Payor Accounts ({payors.length})
        </button>
        <button
          type="button"
          className={`${styles.viewTab} ${activeViewTab === 'deceased' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveViewTab('deceased')}
        >
          ⚰️ All Deceased Relatives ({allDeceasedList.length})
          {stats.unassignedDeceasedCount > 0 && (
            <span className={styles.tabBadgeWarning}>{stats.unassignedDeceasedCount} unassigned</span>
          )}
        </button>
      </div>

      {/* ── Search & Filter Toolbar ── */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <span className={styles.searchIcon}>🔍</span>
          <input
            type="text"
            className={styles.searchInput}
            placeholder={
              activeViewTab === 'deceased'
                ? "Search deceased name, REF no, payor, grave location..."
                : "Search payor name, contact, deceased relative, plot..."
            }
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        <div className={styles.filterGroup}>
          {activeViewTab === 'deceased' && (
            <div className={styles.filterPillsRow}>
              <button
                type="button"
                className={`${styles.filterPillBtn} ${deceasedFilter === 'all' ? styles.filterPillBtnActive : ''}`}
                onClick={() => setDeceasedFilter('all')}
              >
                All ({allDeceasedList.length})
              </button>
              <button
                type="button"
                className={`${styles.filterPillBtn} ${deceasedFilter === 'assigned' ? styles.filterPillBtnActive : ''}`}
                onClick={() => setDeceasedFilter('assigned')}
              >
                ✓ Assigned ({stats.assignedDeceasedCount || allDeceasedList.filter(d => !!d.payorId).length})
              </button>
              <button
                type="button"
                className={`${styles.filterPillBtn} ${deceasedFilter === 'unassigned' ? styles.filterPillBtnActive : ''}`}
                style={{
                  borderColor: deceasedFilter === 'unassigned' ? '#f59e0b' : undefined,
                  color: deceasedFilter === 'unassigned' ? '#f59e0b' : undefined,
                  backgroundColor: deceasedFilter === 'unassigned' ? 'rgba(245,158,11,0.1)' : undefined,
                }}
                onClick={() => setDeceasedFilter('unassigned')}
              >
                ⚠️ Unassigned ({stats.unassignedDeceasedCount || allDeceasedList.filter(d => !d.payorId).length})
              </button>
            </div>
          )}

          <select
            className={styles.selectInput}
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
          >
            <option value="all">All Payment Statuses</option>
            <option value="unpaid">Unpaid Only</option>
            <option value="partially paid">Partially Paid</option>
            <option value="paid">Paid / Up to Date</option>
          </select>

          <select
            className={styles.selectInput}
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
          >
            <option value="name">Sort by Name (A–Z)</option>
            {activeViewTab === 'payors' && <option value="deceasedCount">Most Deceased Relatives</option>}
            <option value="balance">Highest Outstanding Balance</option>
            <option value="unpaidYears">Most Unpaid Years</option>
          </select>
        </div>
      </div>

      {/* ── Table View ── */}
      {activeViewTab === 'deceased' ? (
        <div className={styles.tableWrap}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Deceased Relative</th>
                  <th>Responsible Payor</th>
                  <th>Relationship</th>
                  <th>Grave / Lot Location</th>
                  <th>Last Year Covered</th>
                  <th>Unpaid Years Tracking</th>
                  <th>Rental Fee & Balance</th>
                  <th>Payment Status</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                      ⏳ Loading deceased records and rental tracking…
                    </td>
                  </tr>
                ) : filteredDeceasedList.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                      No deceased persons found matching the filter.
                    </td>
                  </tr>
                ) : (
                  filteredDeceasedList.map(d => (
                    <tr key={d.id}>
                      {/* Deceased Relative */}
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <span style={{ fontWeight: 700, color: '#ffffff', fontSize: '0.88rem' }}>
                            {d.name}
                          </span>
                          <span style={{ fontSize: '0.72rem', color: '#9ca3af' }}>
                            REF: {d.ref} · Died: {d.deathDate || '—'}
                          </span>
                        </div>
                      </td>

                      {/* Responsible Payor */}
                      <td>
                        {d.payorId ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <button
                              type="button"
                              onClick={() => {
                                const matched = payors.find(p => p.id === d.payorId);
                                if (matched) openRelativesModal(matched);
                              }}
                              style={{ background: 'none', border: 'none', color: '#E2C97E', fontWeight: 600, textAlign: 'left', cursor: 'pointer', padding: 0, fontSize: '0.84rem' }}
                              title="Click to view payor details and relatives"
                            >
                              👤 {d.payorName} ↗
                            </button>
                            <span style={{ fontSize: '0.7rem', color: '#9ca3af' }}>
                              {d.payorContact ? `📞 ${d.payorContact}` : ''}
                            </span>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ color: '#f59e0b', fontSize: '0.78rem', fontStyle: 'italic', fontWeight: 600 }}>
                              ⚠️ Unassigned
                            </span>
                            <button
                              type="button"
                              className={styles.btnActionSm}
                              style={{ padding: '3px 8px', fontSize: '0.7rem', borderColor: '#f59e0b', color: '#f59e0b' }}
                              onClick={() => openAssignModal(d)}
                              title="Assign payor to this deceased person"
                            >
                              + Assign
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Relationship */}
                      <td>
                        <span style={{ fontSize: '0.8rem', color: '#d1d5db' }}>
                          {d.relationship || 'Relative'}
                        </span>
                      </td>

                      {/* Grave Location */}
                      <td>
                        <span className={styles.gravePill} title={d.graveLocation}>
                          📍 {d.graveLocation}
                        </span>
                      </td>

                      {/* Last Payment Year Covered */}
                      <td>
                        <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                          Year {d.lastPaymentYear}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#9ca3af' }}>
                          {d.lastPaymentDate ? `Paid ${d.lastPaymentDate}` : 'Burial Year'}
                        </div>
                      </td>

                      {/* Unpaid Years Tracking */}
                      <td>
                        {d.unpaidYearsCount > 0 ? (
                          <div>
                            <span className={styles.unpaidYearsHighlight}>
                              {d.unpaidYearsCount} {d.unpaidYearsCount === 1 ? 'Year' : 'Years'} Unpaid
                            </span>
                            <div className={styles.unpaidYearsRange}>
                              {d.unpaidYearsRange}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span style={{ color: '#4ade80', fontWeight: 700, fontSize: '0.82rem' }}>
                              ✓ Up to Date
                            </span>
                            <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>Fully paid</div>
                          </div>
                        )}
                      </td>

                      {/* Annual Rate & Outstanding Balance */}
                      <td>
                        <div className={styles.outstandingAmount}>
                          ₱{d.outstandingBalance.toLocaleString()}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>
                          Fee: ₱{d.annualRentalRate}/yr
                        </div>
                      </td>

                      {/* Payment Status (Paid, Partially Paid, Unpaid) */}
                      <td>
                        {d.paymentStatus === 'Unpaid' || (d.paymentStatus as any) === 'Overdue' ? (
                          <span className={styles.badgeUnpaid}>⚠️ UNPAID</span>
                        ) : d.paymentStatus === 'Partially Paid' || (d.paymentStatus as any) === 'Partial' ? (
                          <span className={styles.badgePartial}>◐ PARTIAL</span>
                        ) : (
                          <span className={styles.badgePaid}>✓ PAID</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td>
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openAssignModal(d)}
                            title={d.payorId ? "Change responsible payor" : "Assign payor"}
                          >
                            🔗 {d.payorId ? 'Change Payor' : 'Assign Payor'}
                          </button>
                          <button
                            type="button"
                            className={styles.btnActionPrimary}
                            onClick={() => {
                              const p = payors.find(x => x.id === d.payorId);
                              if (p) {
                                openPaymentModal(p, d);
                              } else {
                                openAssignModal(d);
                              }
                            }}
                            title="Record payment"
                          >
                            💳 Pay
                          </button>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openEditGrave(d)}
                            title="Edit grave location or relationship"
                          >
                            ✏️
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className={styles.tableWrap}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Payor Information</th>
                  <th>Deceased Persons Responsible</th>
                  <th>Grave Locations</th>
                  <th>Last Payment Covered</th>
                  <th>Unpaid Years Tracking</th>
                  <th>Total Balance Due</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                      ⏳ Loading payors and rental calculations…
                    </td>
                  </tr>
                ) : filteredPayors.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                      No payors found matching your search.
                    </td>
                  </tr>
                ) : (
                  filteredPayors.map(p => (
                    <tr key={p.id}>
                      {/* Payor Name & Contact */}
                      <td>
                        <div className={styles.payorNameCell}>
                          <span className={styles.payorName}>{p.name}</span>
                          <span className={styles.payorContact}>
                            📞 {p.contactNo} · 📍 {p.address}
                          </span>
                        </div>
                      </td>

                      {/* Number of Deceased Persons per Payor (CLICKABLE) */}
                      <td>
                        <div>
                          <button
                            type="button"
                            className={styles.deceasedCountBadge}
                            onClick={() => openRelativesModal(p)}
                            title="Click to view full list of deceased persons"
                          >
                            <span>⚰️</span>
                            <span>{p.deceasedCount} {p.deceasedCount === 1 ? 'Deceased' : 'Deceased Persons'}</span>
                            <span style={{ fontSize: '0.65rem', opacity: 0.8 }}>↗</span>
                          </button>
                          <div className={styles.deceasedPreviewList} title={p.deceasedList.map(d => d.name).join(', ')}>
                            {p.deceasedList.map(d => d.name).join(', ') || 'No deceased linked'}
                          </div>
                        </div>
                      </td>

                      {/* Grave / Lot Locations */}
                      <td>
                        <div style={{ maxWidth: '170px' }}>
                          {p.deceasedList.slice(0, 2).map(d => (
                            <span key={d.id} className={styles.gravePill} title={`${d.name}: ${d.graveLocation}`}>
                              {d.graveLocation}
                            </span>
                          ))}
                          {p.deceasedList.length > 2 && (
                            <span
                              className={styles.gravePill}
                              style={{ background: '#252932', cursor: 'pointer' }}
                              onClick={() => openRelativesModal(p)}
                            >
                              +{p.deceasedList.length - 2} more
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Last Payment Date & Year Covered */}
                      <td>
                        <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                          {p.latestPaymentYear ? `Year ${p.latestPaymentYear}` : '—'}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#9ca3af' }}>
                          {p.lastPaymentDate ? `Paid on ${p.lastPaymentDate}` : 'No date recorded'}
                        </div>
                      </td>

                      {/* Unpaid Rental Years Tracking */}
                      <td>
                        {p.totalUnpaidYears > 0 ? (
                          <div>
                            <span className={styles.unpaidYearsHighlight}>
                              {p.totalUnpaidYears} {p.totalUnpaidYears === 1 ? 'Year' : 'Years'} Unpaid
                            </span>
                            <div className={styles.unpaidYearsRange}>
                              {p.deceasedList[0]?.unpaidYearsRange || 'Overdue'}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span style={{ color: '#4ade80', fontWeight: 700, fontSize: '0.82rem' }}>
                              ✓ Up to Date
                            </span>
                            <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>No unpaid years</div>
                          </div>
                        )}
                      </td>

                      {/* Total Outstanding Balance */}
                      <td>
                        <div className={styles.outstandingAmount}>
                          ₱{p.totalOutstandingBalance.toLocaleString()}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>
                          {p.deceasedCount} {p.deceasedCount === 1 ? 'grave' : 'graves'} (₱500/yr)
                        </div>
                      </td>

                      {/* Payment Status (Paid, Partially Paid, Unpaid) */}
                      <td>
                        {p.paymentStatus === 'Unpaid' || (p.paymentStatus as any) === 'Overdue' ? (
                          <span className={styles.badgeUnpaid}>⚠️ UNPAID</span>
                        ) : p.paymentStatus === 'Partially Paid' || (p.paymentStatus as any) === 'Partial' ? (
                          <span className={styles.badgePartial}>◐ PARTIAL</span>
                        ) : (
                          <span className={styles.badgePaid}>✓ PAID</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td>
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openRelativesModal(p)}
                            title="View complete deceased relatives and breakdown"
                          >
                            📋 Deceased
                          </button>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openLinkDeceasedModal(p)}
                            title="Link or add a deceased relative under this payor"
                            style={{ borderColor: 'rgba(34, 197, 94, 0.4)', color: '#4ade80' }}
                          >
                            ➕ Relative
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnActionSm} ${styles.btnActionPay}`}
                            onClick={() => openPaymentModal(p)}
                            title="Record rental payment"
                          >
                            💳 Pay
                          </button>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openSmsModal(p)}
                            title="Send SMS Payment Reminder"
                          >
                            💬 SMS
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnActionSm} ${styles.btnActionEdit}`}
                            onClick={() => openEditPayorModal(p)}
                            title="Edit payor details"
                          >
                            ✏️ Edit
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnActionSm} ${styles.btnActionDanger}`}
                            onClick={() => handleDeletePayor(p.id, p.name)}
                            title="Delete payor"
                          >
                            🗑️
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 1: DECEASED RELATIVES & PAYMENT MONITORING MODAL
          ══════════════════════════════════════════════════════════ */}
      {showRelativesModal && selectedPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowRelativesModal(false); }}>
          <div className={`${styles.modal} ${styles.modalXl}`}>
            <div className={styles.modalHeader}>
              <h3>
                <span>👥</span> Payor Details: {selectedPayor.name}
              </h3>
              <button className={styles.modalClose} onClick={() => setShowRelativesModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              {/* Payor Info Card */}
              <div className={styles.payorBanner}>
                <div>
                  <div className={styles.bannerName}>{selectedPayor.name}</div>
                  <div className={styles.bannerMeta}>
                    <span>📞 Contact: <strong>{selectedPayor.contactNo}</strong></span>
                    <span>📍 Address: <strong>{selectedPayor.address}</strong></span>
                    <span>⚰️ Responsible for: <strong>{selectedPayor.deceasedCount} Deceased Person(s)</strong></span>
                  </div>
                </div>

                <div className={styles.bannerStats}>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Total Unpaid Years</div>
                    <div className={styles.bannerStatValue} style={{ color: selectedPayor.totalUnpaidYears > 0 ? '#f87171' : '#4ade80' }}>
                      {selectedPayor.totalUnpaidYears} Yrs
                    </div>
                  </div>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Combined Outstanding</div>
                    <div className={styles.bannerStatValue}>
                      ₱{selectedPayor.totalOutstandingBalance.toLocaleString()}
                    </div>
                  </div>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Overall Status</div>
                    <div>
                      {selectedPayor.paymentStatus === 'Overdue' ? (
                        <span className={styles.badgeOverdue}>OVERDUE</span>
                      ) : (
                        <span className={styles.badgePaid}>PAID</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Navigation Tabs inside modal */}
              <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #282b33', paddingBottom: '10px', marginBottom: '14px' }}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{
                    background: activeModalTab === 'relatives' ? '#2563eb' : '#1e222b',
                    color: '#ffffff',
                    border: 'none',
                  }}
                  onClick={() => setActiveModalTab('relatives')}
                >
                  ⚰️ Deceased Relatives & Graves ({selectedPayor.deceasedList.length})
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{
                    background: activeModalTab === 'history' ? '#2563eb' : '#1e222b',
                    color: '#ffffff',
                    border: 'none',
                  }}
                  onClick={() => setActiveModalTab('history')}
                >
                  📜 Rental Payment History ({selectedPayor.paymentHistory.length})
                </button>
              </div>

              {/* Tab 1: Deceased Relatives Breakdown */}
              {activeModalTab === 'relatives' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
                    <span style={{ fontSize: '0.84rem', color: '#9ca3af' }}>
                      Deceased relatives under <strong>{selectedPayor.name}</strong> ({selectedPayor.deceasedList.length}):
                    </span>
                    <button
                      type="button"
                      className={styles.btnAddPayor}
                      style={{ padding: '6px 14px', fontSize: '0.8rem' }}
                      onClick={() => openLinkDeceasedModal(selectedPayor)}
                    >
                      ➕ Link / Add Deceased Relative
                    </button>
                  </div>

                  {selectedPayor.deceasedList.length === 0 ? (
                    <div className={styles.emptyDeceasedBox}>
                      <span style={{ fontSize: '2.4rem' }}>⚰️</span>
                      <div>No deceased relatives currently assigned to {selectedPayor.name}.</div>
                      <button
                        type="button"
                        className={styles.btnAddPayor}
                        onClick={() => openLinkDeceasedModal(selectedPayor)}
                      >
                        ➕ Link or Register First Deceased Relative
                      </button>
                    </div>
                  ) : (
                    <div className={styles.relativesList}>
                      {selectedPayor.deceasedList.map(d => (
                        <div key={d.id} className={styles.relativeCard}>
                          <div className={styles.relativeCardHeader}>
                            <div className={styles.relativeName}>
                              <span>⚰️ {d.name}</span>
                              <span className={styles.relTag}>{d.relationship}</span>
                              {d.paymentStatus === 'Overdue' ? (
                                <span className={styles.badgeOverdue}>⚠️ Overdue: {d.unpaidYearsCount} Yrs ({d.unpaidYearsRange})</span>
                              ) : (
                                <span className={styles.badgePaid}>✓ Fully Paid</span>
                              )}
                            </div>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className={styles.btnActionSm}
                                onClick={() => openEditGrave(d)}
                                title="Edit grave location or relationship"
                              >
                                ✏️ Edit Plot
                              </button>
                              <button
                                type="button"
                                className={`${styles.btnActionSm} ${styles.btnActionPay}`}
                                onClick={() => openPaymentModal(selectedPayor, d)}
                                title="Record payment specifically for this relative"
                              >
                                💳 Record Payment
                              </button>
                              <button
                                type="button"
                                className={`${styles.btnActionSm} ${styles.btnActionDanger}`}
                                onClick={() => handleUnlinkDeceased(d.id, d.name)}
                                title="Unlink this relative from this payor"
                              >
                                ✕ Unlink
                              </button>
                            </div>
                          </div>

                          <div className={styles.relativeDetailsGrid}>
                            <div>
                              <div className={styles.detailItemLabel}>Grave / Lot Location</div>
                              <div className={styles.detailItemValue}>🪦 {d.graveLocation}</div>
                            </div>
                            <div>
                              <div className={styles.detailItemLabel}>Date of Death / Burial</div>
                              <div className={styles.detailItemValue}>{d.deathDate || `Year ${d.burialYear}`}</div>
                            </div>
                            <div>
                              <div className={styles.detailItemLabel}>Annual Rental Rate</div>
                              <div className={styles.detailItemValue}>₱{d.annualRentalRate.toLocaleString()} / year</div>
                            </div>
                            <div>
                              <div className={styles.detailItemLabel}>Last Covered Year</div>
                              <div className={styles.detailItemValue}>Year {d.lastPaymentYear}</div>
                            </div>
                            <div>
                              <div className={styles.detailItemLabel}>Unpaid Years Range</div>
                              <div className={styles.detailItemValue} style={{ color: d.unpaidYearsCount > 0 ? '#f87171' : '#4ade80' }}>
                                {d.unpaidYearsRange} ({d.unpaidYearsCount} yrs)
                              </div>
                            </div>
                            <div>
                              <div className={styles.detailItemLabel}>Outstanding Balance</div>
                              <div className={styles.detailItemValue} style={{ color: '#fbbf24' }}>
                                ₱{d.outstandingBalance.toLocaleString()}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Payment History */}
              {activeModalTab === 'history' && (
                <div>
                  {selectedPayor.paymentHistory.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px', color: '#9ca3af' }}>
                      No payment history recorded yet for this payor. Click &quot;Record Payment&quot; to add.
                    </div>
                  ) : (
                    <table className={styles.table} style={{ minWidth: '100%' }}>
                      <thead>
                        <tr>
                          <th>OR Number</th>
                          <th>Deceased Person</th>
                          <th>Amount Paid</th>
                          <th>Date Paid</th>
                          <th>Method</th>
                          <th>Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedPayor.paymentHistory.map(pay => (
                          <tr key={pay.id}>
                            <td style={{ fontWeight: 700, color: '#fbbf24' }}>{pay.orNo || pay.ref}</td>
                            <td>{pay.deceasedName}</td>
                            <td style={{ fontWeight: 700, color: '#4ade80' }}>₱{pay.amountPaid.toLocaleString()}</td>
                            <td>{pay.datePaid || '—'}</td>
                            <td>{pay.method || 'Cash'}</td>
                            <td style={{ color: '#9ca3af', fontSize: '0.74rem' }}>{pay.remarks || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <button className={styles.btnSecondary} onClick={() => openSmsModal(selectedPayor)}>
                💬 Send SMS Reminder
              </button>
              <button
                className={styles.btnPrimary}
                onClick={() => openPaymentModal(selectedPayor)}
              >
                💳 Record Rental Payment
              </button>
              <button className={styles.btnSecondary} onClick={() => setShowRelativesModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 2: RECORD CEMETERY RENTAL PAYMENT MODAL
          ══════════════════════════════════════════════════════════ */}
      {showPaymentModal && paymentTargetPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowPaymentModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>💳</span> Record Cemetery Rental Payment</h3>
              <button className={styles.modalClose} onClick={() => setShowPaymentModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={paymentTargetPayor.name}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Select Deceased Relative</label>
                <select
                  className={styles.formInput}
                  value={paymentTargetDeceased?.id || ''}
                  onChange={e => handleDeceasedSelectInPayment(e.target.value)}
                >
                  {paymentTargetPayor.deceasedList.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.relationship}) — Grave: {d.graveLocation} (Unpaid: {d.unpaidYearsRange})
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Official Receipt (OR) No. *</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    placeholder="e.g. OR-84920"
                    value={payFormOR}
                    onChange={e => setPayFormOR(e.target.value)}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Payment Date *</label>
                  <input
                    type="date"
                    className={styles.formInput}
                    value={payFormDate}
                    onChange={e => setPayFormDate(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Years to Cover</label>
                  <select
                    className={styles.formInput}
                    value={payFormYearsCovered}
                    onChange={e => handleYearsCoveredChange(parseInt(e.target.value))}
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(y => (
                      <option key={y} value={y}>
                        {y} {y === 1 ? 'Year' : 'Years'} (₱{(y * (paymentTargetDeceased?.annualRentalRate || 500)).toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Target Covered Year</label>
                  <input
                    type="number"
                    className={styles.formInput}
                    value={payFormYear}
                    onChange={e => setPayFormYear(parseInt(e.target.value))}
                  />
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Amount Paid (₱) *</label>
                  <input
                    type="number"
                    className={styles.formInput}
                    value={payFormAmount}
                    onChange={e => setPayFormAmount(e.target.value)}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Payment Method</label>
                  <select
                    className={styles.formInput}
                    value={payFormMethod}
                    onChange={e => setPayFormMethod(e.target.value)}
                  >
                    <option value="Cash">Cash</option>
                    <option value="GCash">GCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Check">Check</option>
                  </select>
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Remarks / Notes (Optional)</label>
                <input
                  type="text"
                  className={styles.formInput}
                  placeholder="e.g. Paid in full for cemetery lot rental"
                  value={payFormRemarks}
                  onChange={e => setPayFormRemarks(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                className={styles.btnSecondary}
                onClick={() => setShowPaymentModal(false)}
                disabled={isSubmittingPayment}
              >
                Cancel
              </button>
              <button
                className={styles.btnPrimary}
                onClick={handleSavePayment}
                disabled={isSubmittingPayment}
              >
                {isSubmittingPayment ? 'Saving…' : 'Save & Issue Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 3: SMS PAYMENT REMINDER
          ══════════════════════════════════════════════════════════ */}
      {showSmsModal && smsPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowSmsModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>💬</span> Send Rental Reminder SMS</h3>
              <button className={styles.modalClose} onClick={() => setShowSmsModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={smsPayor.name}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Recipient Contact Number (Semaphore)</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={smsPayor.contactNo}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Message Text</label>
                <textarea
                  className={styles.formInput}
                  rows={4}
                  value={smsMessage}
                  onChange={e => setSmsMessage(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                className={styles.btnSecondary}
                onClick={() => setShowSmsModal(false)}
                disabled={isSendingSms}
              >
                Cancel
              </button>
              <button
                className={styles.btnPrimary}
                onClick={handleSendSms}
                disabled={isSendingSms}
              >
                {isSendingSms ? 'Sending…' : 'Send SMS via Semaphore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 4: EDIT GRAVE LOCATION / RELATIONSHIP
          ══════════════════════════════════════════════════════════ */}
      {showEditGraveModal && editDeceased && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowEditGraveModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>✏️</span> Edit Grave & Relationship: {editDeceased.name}</h3>
              <button className={styles.modalClose} onClick={() => setShowEditGraveModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Grave / Lot Location</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={editGraveLoc}
                  onChange={e => setEditGraveLoc(e.target.value)}
                  placeholder="e.g. Section B - Plot 14, Lower Cemetery Lot 02"
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Relationship to Payor</label>
                <select
                  className={styles.formInput}
                  value={editRel}
                  onChange={e => setEditRel(e.target.value)}
                >
                  <option value="Spouse">Spouse</option>
                  <option value="Father">Father</option>
                  <option value="Mother">Mother</option>
                  <option value="Child">Child</option>
                  <option value="Sibling">Sibling</option>
                  <option value="Grandparent">Grandparent</option>
                  <option value="Relative">Relative</option>
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Annual Rental Rate (₱ / year)</label>
                <input
                  type="number"
                  className={styles.formInput}
                  value={editRate}
                  onChange={e => setEditRate(parseFloat(e.target.value))}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button className={styles.btnSecondary} onClick={() => setShowEditGraveModal(false)}>
                Cancel
              </button>
              <button className={styles.btnPrimary} onClick={handleSaveGraveEdit}>
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 5: ADD NEW PAYOR (MANUAL ENTRY)
          ══════════════════════════════════════════════════════════ */}
      {showAddPayorModal && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowAddPayorModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>➕</span> Register New Payor</h3>
              <button className={styles.modalClose} onClick={() => setShowAddPayorModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.infoBanner}>
                ℹ️ Adding a payor allows you to assign deceased relatives, monitor annual cemetery rental dues, and issue official payment receipts.
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor Full Name *</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={newPayorName}
                  onChange={e => setNewPayorName(e.target.value)}
                  placeholder="e.g. Juan Dela Cruz"
                  autoFocus
                />
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Contact Number (Mobile / Tel)</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    value={newPayorContact}
                    onChange={e => setNewPayorContact(e.target.value)}
                    placeholder="e.g. 09171234567"
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Email Address</label>
                  <input
                    type="email"
                    className={styles.formInput}
                    value={newPayorEmail}
                    onChange={e => setNewPayorEmail(e.target.value)}
                    placeholder="e.g. payor@gmail.com"
                  />
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Complete Residential Address</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={newPayorAddress}
                  onChange={e => setNewPayorAddress(e.target.value)}
                  placeholder="e.g. Zone 2, Upper Jasaan, Misamis Oriental"
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Notes / Family Background</label>
                <textarea
                  className={styles.formInput}
                  rows={3}
                  value={newPayorNotes}
                  onChange={e => setNewPayorNotes(e.target.value)}
                  placeholder="Optional internal remarks regarding this payor account..."
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setShowAddPayorModal(false)}
                disabled={isSubmittingPayor}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleCreatePayor}
                disabled={isSubmittingPayor}
              >
                {isSubmittingPayor ? 'Saving…' : '✓ Create Payor Account'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 6: EDIT PAYOR DETAILS
          ══════════════════════════════════════════════════════════ */}
      {showEditPayorModal && editPayorTarget && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowEditPayorModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>✏️</span> Edit Payor Details: {editPayorTarget.name}</h3>
              <button className={styles.modalClose} onClick={() => setShowEditPayorModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor Full Name</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={editPayorTarget.name}
                  disabled
                  style={{ opacity: 0.7, cursor: 'not-allowed' }}
                />
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Contact Number</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    value={editPayorContact}
                    onChange={e => setEditPayorContact(e.target.value)}
                    placeholder="e.g. 09171234567"
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Email Address</label>
                  <input
                    type="email"
                    className={styles.formInput}
                    value={editPayorEmail}
                    onChange={e => setEditPayorEmail(e.target.value)}
                    placeholder="e.g. payor@gmail.com"
                  />
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Address</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={editPayorAddress}
                  onChange={e => setEditPayorAddress(e.target.value)}
                  placeholder="Residential Address"
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Notes</label>
                <textarea
                  className={styles.formInput}
                  rows={3}
                  value={editPayorNotes}
                  onChange={e => setEditPayorNotes(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setShowEditPayorModal(false)}
                disabled={isUpdatingPayor}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleUpdatePayorSubmit}
                disabled={isUpdatingPayor}
              >
                {isUpdatingPayor ? 'Saving…' : '✓ Update Payor Details'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 7: LINK / ADD DECEASED RELATIVE UNDER PAYOR
          ══════════════════════════════════════════════════════════ */}
      {showLinkDeceasedModal && linkTargetPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowLinkDeceasedModal(false); }}>
          <div className={`${styles.modal} ${styles.modalXl}`}>
            <div className={styles.modalHeader}>
              <h3><span>⚰️</span> Link / Add Deceased Relative under {linkTargetPayor.name}</h3>
              <button className={styles.modalClose} onClick={() => setShowLinkDeceasedModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              {/* Mode Toggle Tabs */}
              <div className={styles.modeToggleGroup}>
                <button
                  type="button"
                  className={`${styles.modeToggleBtn} ${linkMode === 'existing' ? styles.modeToggleBtnActive : ''}`}
                  onClick={() => setLinkMode('existing')}
                >
                  <span>🔗</span> Link from Existing Cemetery Inventory
                </button>
                <button
                  type="button"
                  className={`${styles.modeToggleBtn} ${linkMode === 'new' ? styles.modeToggleBtnActive : ''}`}
                  onClick={() => setLinkMode('new')}
                >
                  <span>➕</span> Register Brand New Deceased Relative
                </button>
              </div>

              {/* Mode 1: Link Existing Deceased Record */}
              {linkMode === 'existing' && (
                <div>
                  <div className={styles.infoBanner}>
                    🔗 Select any deceased person already registered in the cemetery inventory to associate with <strong>{linkTargetPayor.name}</strong>. This updates their responsible payor and links their rental payment records.
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Select Deceased Person *</label>
                    <select
                      className={styles.selectDropdown}
                      value={selectedDeceasedId}
                      onChange={e => {
                        const id = e.target.value;
                        setSelectedDeceasedId(id);
                        const found = availableDeceasedList.find(x => x.id === id);
                        if (found) {
                          if (found.graveLocation && found.graveLocation !== 'Unassigned Plot') {
                            setLinkGraveLocation(found.graveLocation);
                          }
                          if (found.relationship && found.relationship !== 'Relative') {
                            setLinkRelationship(found.relationship);
                          }
                        }
                      }}
                    >
                      <option value="">-- Choose a Deceased Record ({availableDeceasedList.length} total) --</option>
                      {availableDeceasedList.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.name} [{item.ref}] — Plot: {item.graveLocation} {item.currentPayor ? `(Current: ${item.currentPayor})` : '(Unassigned)'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Relationship to Payor</label>
                      <select
                        className={styles.formInput}
                        value={linkRelationship}
                        onChange={e => setLinkRelationship(e.target.value)}
                      >
                        <option value="Spouse">Spouse</option>
                        <option value="Father">Father</option>
                        <option value="Mother">Mother</option>
                        <option value="Child">Child</option>
                        <option value="Sibling">Sibling</option>
                        <option value="Grandparent">Grandparent</option>
                        <option value="Relative">Relative</option>
                      </select>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Grave / Lot Location</label>
                      <input
                        type="text"
                        className={styles.formInput}
                        value={linkGraveLocation}
                        onChange={e => setLinkGraveLocation(e.target.value)}
                        placeholder="e.g. Section A - Plot 12, Lower Cemetery Lot 04"
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Annual Rental Fee (₱ / year)</label>
                      <input
                        type="number"
                        className={styles.formInput}
                        value={linkAnnualRate}
                        onChange={e => setLinkAnnualRate(parseFloat(e.target.value) || 500)}
                      />
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Last Covered Payment Year</label>
                      <input
                        type="number"
                        className={styles.formInput}
                        value={linkLastPaymentYear}
                        onChange={e => setLinkLastPaymentYear(parseInt(e.target.value) || new Date().getFullYear())}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Mode 2: Register New Deceased Relative */}
              {linkMode === 'new' && (
                <div>
                  <div className={styles.infoBanner}>
                    ➕ Register a brand new deceased person directly under <strong>{linkTargetPayor.name}</strong>. This automatically creates their deceased record in the cemetery database and associates them with this payor.
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Deceased Person Full Name *</label>
                    <input
                      type="text"
                      className={styles.formInput}
                      value={newDeceasedName}
                      onChange={e => setNewDeceasedName(e.target.value)}
                      placeholder="e.g. Maria Dela Cruz"
                    />
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Relationship to Payor</label>
                      <select
                        className={styles.formInput}
                        value={linkRelationship}
                        onChange={e => setLinkRelationship(e.target.value)}
                      >
                        <option value="Spouse">Spouse</option>
                        <option value="Father">Father</option>
                        <option value="Mother">Mother</option>
                        <option value="Child">Child</option>
                        <option value="Sibling">Sibling</option>
                        <option value="Grandparent">Grandparent</option>
                        <option value="Relative">Relative</option>
                      </select>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Grave / Lot Location</label>
                      <input
                        type="text"
                        className={styles.formInput}
                        value={linkGraveLocation}
                        onChange={e => setLinkGraveLocation(e.target.value)}
                        placeholder="e.g. Section B - Plot 08, Lower Cemetery Lot 11"
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Date of Death / Burial</label>
                      <input
                        type="date"
                        className={styles.formInput}
                        value={newDeceasedDeath}
                        onChange={e => setNewDeceasedDeath(e.target.value)}
                      />
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Date of Birth (Optional)</label>
                      <input
                        type="date"
                        className={styles.formInput}
                        value={newDeceasedBirth}
                        onChange={e => setNewDeceasedBirth(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Annual Rental Rate (₱ / year)</label>
                      <input
                        type="number"
                        className={styles.formInput}
                        value={linkAnnualRate}
                        onChange={e => setLinkAnnualRate(parseFloat(e.target.value) || 500)}
                      />
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Last Covered Payment Year</label>
                      <input
                        type="number"
                        className={styles.formInput}
                        value={linkLastPaymentYear}
                        onChange={e => setLinkLastPaymentYear(parseInt(e.target.value) || new Date().getFullYear())}
                      />
                    </div>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Remarks / Grave Notes</label>
                    <input
                      type="text"
                      className={styles.formInput}
                      value={newDeceasedRemarks}
                      onChange={e => setNewDeceasedRemarks(e.target.value)}
                      placeholder="Optional notes regarding the lot, burial, or headstone..."
                    />
                  </div>
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setShowLinkDeceasedModal(false)}
                disabled={isSubmittingLink}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleLinkDeceasedSubmit}
                disabled={isSubmittingLink}
              >
                {isSubmittingLink
                  ? 'Saving…'
                  : linkMode === 'existing'
                  ? '✓ Link Selected Deceased'
                  : '✓ Register & Link Deceased'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 8: QUICK ASSIGN / CHANGE PAYOR MODAL
          ══════════════════════════════════════════════════════════ */}
      {showAssignModal && assignTargetDeceased && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowAssignModal(false); }}>
          <div className={`${styles.modal} ${styles.modalMd}`}>
            <div className={styles.modalHeader}>
              <h3>
                <span>🔗</span> {assignTargetDeceased.payorId ? 'Change Responsible Payor' : 'Assign Payor to Deceased'}
              </h3>
              <button className={styles.modalClose} onClick={() => setShowAssignModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div style={{ background: '#1c202a', padding: '12px 14px', borderRadius: '8px', marginBottom: '16px', border: '1px solid #2a3142' }}>
                <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#ffffff' }}>
                  ⚰️ {assignTargetDeceased.name}
                </div>
                <div style={{ fontSize: '0.74rem', color: '#9ca3af', marginTop: '3px' }}>
                  REF: {assignTargetDeceased.ref} · Grave: {assignTargetDeceased.graveLocation} · {assignTargetDeceased.unpaidYearsCount} Unpaid Years (₱{assignTargetDeceased.outstandingBalance.toLocaleString()})
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Select Responsible Payor *</label>
                <select
                  className={styles.formInput}
                  value={assignSelectedPayorId}
                  onChange={e => setAssignSelectedPayorId(e.target.value)}
                >
                  <option value="">-- Choose a Registered Payor ({payors.length} available) --</option>
                  {payors.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.deceasedCount} relatives · {p.contactNo})
                    </option>
                  ))}
                </select>
                <div style={{ fontSize: '0.72rem', color: '#9ca3af', marginTop: '4px' }}>
                  Need a new payor? Use &ldquo;➕ Add Payor&rdquo; in the page header to create one first.
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Relationship to Payor</label>
                  <select
                    className={styles.formInput}
                    value={assignRelationship}
                    onChange={e => setAssignRelationship(e.target.value)}
                  >
                    <option value="Spouse">Spouse</option>
                    <option value="Parent">Parent</option>
                    <option value="Child">Child</option>
                    <option value="Sibling">Sibling</option>
                    <option value="Grandparent">Grandparent</option>
                    <option value="Relative">Relative</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Grave / Lot Location</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    value={assignGraveLoc}
                    onChange={e => setAssignGraveLoc(e.target.value)}
                    placeholder="e.g. Section B, Plot 42"
                  />
                </div>
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setShowAssignModal(false)}
                disabled={isSubmittingAssign}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleSaveAssignment}
                disabled={isSubmittingAssign}
              >
                {isSubmittingAssign ? 'Saving…' : '✓ Save Assignment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
