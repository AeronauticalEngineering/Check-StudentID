'use client';

import { useState, useEffect, useCallback, useMemo, use } from 'react';
import Link from 'next/link';
import { db } from '../../../../../lib/firebase';
import {
  doc, getDoc, updateDoc, collection, query,
  where, getDocs, writeBatch, serverTimestamp, deleteDoc, onSnapshot, limit, orderBy
} from 'firebase/firestore';
import Papa from 'papaparse';
import { CSVLink } from 'react-csv';
import ExaminerScoringModal from '../../../../../components/ExaminerScoringModal';
import WrittenExamScoringModal from '../../../../../components/WrittenExamScoringModal';
import { downloadCertificatePNG, downloadCertificatePDF, getCertificatePreviewDataUrl } from '../../../../../lib/certificateGenerator';
import { StationSvgIcon } from '../../../../../components/StationIcons';

function formatSeatLabel(zoneName, runningNumber, labelFormat) {
  const numStr = runningNumber.toString().padStart(3, '0');
  if (labelFormat === 'numberOnly') {
    return numStr;
  }
  if (labelFormat === 'withZone') {
    if (/^[A-Za-z]+$/.test(zoneName)) {
      return `${zoneName}${numStr}`;
    }
    return `${zoneName}-${numStr}`;
  }
  if (/^[A-Za-z]+$/.test(zoneName)) {
    return `${zoneName}${numStr}`;
  }
  return numStr;
}
import { useModal } from '../../../../../context/ModalContext';

// Helper function to translate status to Thai
const translateStatus = (status, checkedOut = false) => {
  if (checkedOut) return 'จบกิจกรรมแล้ว (เช็คเอาต์)';
  switch (status) {
    case 'checked-in': return 'เช็คอินแล้ว';
    case 'registered': return 'ลงทะเบียนแล้ว';
    case 'calling': return 'กำลังเรียก';
    case 'called': return 'เรียกคิวแล้ว';
    case 'interviewing':
    case 'serving': return 'สอบสัมภาษณ์';
    case 'completed': return 'จบกิจกรรมแล้ว';
    case 'waitlisted': return 'รอคิว';
    case 'cancelled': return 'ยกเลิกแล้ว';
    case 'absent': return 'ไม่มารายงานตัว';
    case 'skipped': return 'ข้ามคิว';
    default: {
      if (!status) return 'ลงทะเบียนแล้ว';
      const lower = String(status).toLowerCase();
      if (lower.includes('call')) return 'กำลังเรียก';
      if (lower.includes('interview')) return 'สอบสัมภาษณ์';
      if (lower.includes('check')) return 'เช็คอินแล้ว';
      if (lower.includes('complete')) return 'จบกิจกรรมแล้ว';
      if (lower.includes('cancel')) return 'ยกเลิกแล้ว';
      if (lower.includes('wait')) return 'รอคิว';
      return status;
    }
  }
};

const StatusBadge = ({ status, checkedOut = false, hasEvaluated = false }) => {
  let colorClass = 'bg-slate-100 text-slate-700 border-slate-200';
  if (checkedOut || status === 'completed') {
    colorClass = 'bg-purple-50 text-purple-700 border-purple-200 font-medium';
  } else if (hasEvaluated && status === 'checked-in') {
    colorClass = 'bg-blue-50 text-blue-700 border-blue-200 font-medium';
  } else {
    switch (status) {
      case 'checked-in': colorClass = 'bg-emerald-50 text-emerald-700 border-emerald-200'; break;
      case 'registered': colorClass = 'bg-blue-50 text-blue-700 border-blue-200'; break;
      case 'calling':
      case 'called': colorClass = 'bg-amber-50 text-amber-700 border-amber-300 font-semibold animate-pulse'; break;
      case 'interviewing':
      case 'serving': colorClass = 'bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold'; break;
      case 'waitlisted': colorClass = 'bg-orange-50 text-orange-700 border-orange-200'; break;
      case 'cancelled':
      case 'absent':
      case 'skipped': colorClass = 'bg-red-50 text-red-700 border-red-200'; break;
      default: {
        const lower = String(status || '').toLowerCase();
        if (lower.includes('call')) colorClass = 'bg-amber-50 text-amber-700 border-amber-300 font-semibold animate-pulse';
        break;
      }
    }
  }

  const label = checkedOut
    ? 'จบกิจกรรมแล้ว (เช็คเอาต์)'
    : (hasEvaluated && status === 'checked-in')
    ? 'ประเมินแล้ว (รอเช็คเอาต์)'
    : translateStatus(status, checkedOut);

  return (
    <span className={`inline-block px-2.5 py-0.5 rounded text-xs border font-medium whitespace-nowrap ${colorClass}`}>
      {label}
    </span>
  );
};

export default function SeatAssignmentPage({ params }) {
  const { id: activityId } = use(params);
  const { showAlert, showConfirm, showToast } = useModal();
  const [activity, setActivity] = useState(null);
  const [registrants, setRegistrants] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState('');


  const [form, setForm] = useState({
    fullName: '', fullNameEn: '', studentId: '', nationalId: '', course: '', quota: '', writtenExamScore: '', timeSlot: '', displayQueueNumber: '', certificateUrl: '', status: 'registered'
  });

  const [certModal, setCertModal] = useState({
    isOpen: false,
    regId: null,
    studentName: '',
    url: ''
  });
  const [certPreview, setCertPreview] = useState({ isOpen: false, data: null, previewUrl: '', isGenerating: false });
  const [stationModalReg, setStationModalReg] = useState(null);

  const [editStates, setEditStates] = useState({});
  const [originalEditStates, setOriginalEditStates] = useState({});
  const [isEditMode, setIsEditMode] = useState(false);
  const [courseOptions, setCourseOptions] = useState([]);
  const [timeSlotOptions, setTimeSlotOptions] = useState([]);
  const [activityChannels, setActivityChannels] = useState([]);

  // Sorting state
  const [sortConfig, setSortConfig] = useState({ key: 'importOrder', direction: 'asc' });
  const [showSummary, setShowSummary] = useState(false);
  const [editingCounter, setEditingCounter] = useState(null);
  const [scoringRegistrant, setScoringRegistrant] = useState(null);
  const [writtenExamModalReg, setWrittenExamModalReg] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: null,
    type: 'danger'
  });
  const [isSyncingProfiles, setIsSyncingProfiles] = useState(false);

  useEffect(() => {
    const unsubCourses = onSnapshot(query(collection(db, 'courseOptions'), orderBy('priority'), orderBy('name')), (snapshot) => {
      setCourseOptions(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });

    const timeSlotsQuery = query(collection(db, 'timeSlotOptions'), orderBy('name'));
    const unsubTimeSlots = onSnapshot(timeSlotsQuery, (snapshot) => {
      setTimeSlotOptions(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });

    return () => {
      unsubCourses();
      unsubTimeSlots();
    };
  }, []);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const activityDoc = await getDoc(doc(db, 'activities', activityId));
      if (activityDoc.exists()) {
        setActivity({ id: activityDoc.id, ...activityDoc.data() });
      }

      try {
        const chSnap = await getDocs(query(collection(db, 'queueChannels'), where('activityId', '==', activityId)));
        setActivityChannels(chSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (chErr) {
        console.warn('Failed to load queueChannels for seats page:', chErr);
      }

      const q = query(collection(db, 'registrations'), where('activityId', '==', activityId));
      const snapshot = await getDocs(q);
      const registrantsData = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

      registrantsData.sort((a, b) => {
        if (a.importOrder !== undefined && b.importOrder !== undefined) {
          return a.importOrder - b.importOrder;
        }
        return (a.fullName || '').localeCompare(b.fullName || '');
      });
      setRegistrants(registrantsData);

      const initialEdits = {};
      registrantsData.forEach(r => {
        initialEdits[r.id] = {
          fullName: r.fullName || '',
          fullNameEn: r.fullNameEn || '',
          studentId: r.studentId || '',
          nationalId: r.nationalId || '',
          seatNumber: r.seatNumber || '',
          course: r.course || '',
          quota: r.quota || r.evaluationScore?.quota || '',
          writtenExamScore: r.writtenExamScore !== undefined && r.writtenExamScore !== null ? String(r.writtenExamScore) : (r.examScore !== undefined && r.examScore !== null ? String(r.examScore) : ''),
          timeSlot: r.timeSlot || '',
          status: r.status || 'registered',
          displayQueueNumber: r.displayQueueNumber || '',
          certificateUrl: r.certificateUrl || '',
          certificateApproved: r.certificateApproved || false
        };
      });
      setEditStates(initialEdits);
      setOriginalEditStates(JSON.parse(JSON.stringify(initialEdits)));

    } catch (error) {
      console.error("เกิดข้อผิดพลาดในการดึงข้อมูล:", error);
      setMessage(`เกิดข้อผิดพลาด: ${error.message}`);
    } finally {
      setIsLoading(false);
    }
  }, [activityId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleSort = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const sortedRegistrants = [...registrants].sort((a, b) => {
    if (sortConfig.key === 'importOrder') {
      const valA = a.importOrder !== undefined ? a.importOrder : 999999;
      const valB = b.importOrder !== undefined ? b.importOrder : 999999;
      return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
    }

    if (sortConfig.key === 'quota') {
      const valA = (a.quota || a.evaluationScore?.quota || '').toString().toLowerCase();
      const valB = (b.quota || b.evaluationScore?.quota || '').toString().toLowerCase();
      if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
      if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    }

    if (sortConfig.key === 'passedStations') {
      const stationsList = activity?.stations || [];
      const getPassedCount = (r) => stationsList.filter(s => r.passedStations?.[s.id]?.passed).length;
      const valA = getPassedCount(a);
      const valB = getPassedCount(b);
      return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
    }

    const valA = (a[sortConfig.key] || '').toString().toLowerCase();
    const valB = (b[sortConfig.key] || '').toString().toLowerCase();

    if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
    if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
    return 0;
  });

  const handleInputChange = (registrantId, field, value) => {
    let finalValue = value;
    if (field === 'seatNumber' || field === 'fullNameEn') {
      finalValue = value.toUpperCase();
    }
    if (field === 'nationalId') {
      finalValue = value.replace(/\D/g, '').slice(0, 13);
    }
    setEditStates(prev => ({
      ...prev,
      [registrantId]: { ...prev[registrantId], [field]: finalValue }
    }));
  };

  const handleUpdateAll = async () => {
    // Validate nationalId for all registrants before saving
    for (const reg of registrants) {
      const updatedData = editStates[reg.id];
      if (updatedData?.nationalId) {
        const cleanNat = String(updatedData.nationalId).replace(/\D/g, '');
        if (cleanNat.length !== 13) {
          setMessage(`❌ เลขบัตรประชาชนของ "${updatedData.fullName || reg.fullName}" ไม่ครบ 13 หลัก (ปัจจุบันมี ${cleanNat.length} หลัก)`);
          return;
        }
      }
    }

    setIsLoading(true);
    setMessage('กำลังบันทึกข้อมูล...');
    try {
      // Find only rows that were actually modified (dirty check)
      const dirtyRegistrants = registrants.filter(reg => {
        const current = editStates[reg.id];
        const original = originalEditStates[reg.id];
        if (!current || !original) return false;
        return Object.keys(current).some(key => current[key] !== original[key]);
      });

      if (dirtyRegistrants.length === 0) {
        setIsEditMode(false);
        setIsLoading(false);
        setMessage('ไม่มีข้อมูลที่เปลี่ยนแปลง');
        setTimeout(() => setMessage(''), 2000);
        return;
      }

      // Process in chunks of 200 to safely stay under Firestore batch limit of 500
      const CHUNK_SIZE = 200;
      for (let i = 0; i < dirtyRegistrants.length; i += CHUNK_SIZE) {
        const chunk = dirtyRegistrants.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);

        for (const reg of chunk) {
          const current = editStates[reg.id];
          const original = originalEditStates[reg.id];
          if (!current) continue;

          // Build selective payload of only modified fields
          const regUpdatePayload = {};
          if (current.fullName !== undefined && current.fullName !== original?.fullName) {
            regUpdatePayload.fullName = current.fullName.trim();
          }
          if (current.fullNameEn !== undefined && current.fullNameEn !== original?.fullNameEn) {
            regUpdatePayload.fullNameEn = current.fullNameEn ? current.fullNameEn.trim().toUpperCase() : null;
          }
          if (current.studentId !== undefined && current.studentId !== original?.studentId) {
            regUpdatePayload.studentId = current.studentId.trim();
          }
          if (current.nationalId !== undefined && current.nationalId !== original?.nationalId) {
            regUpdatePayload.nationalId = current.nationalId.trim();
          }
          if (current.seatNumber !== undefined && current.seatNumber !== original?.seatNumber) {
            regUpdatePayload.seatNumber = current.seatNumber ? current.seatNumber.trim().toUpperCase() : '';
          }
          if (current.course !== undefined && current.course !== original?.course) {
            regUpdatePayload.course = current.course;
          }
          if (current.quota !== undefined && current.quota !== original?.quota) {
            regUpdatePayload.quota = current.quota.trim();
          }
          if (current.writtenExamScore !== undefined && current.writtenExamScore !== original?.writtenExamScore) {
            const trimmedScore = String(current.writtenExamScore).trim();
            regUpdatePayload.writtenExamScore = trimmedScore !== '' ? trimmedScore : null;
          }
          if (current.timeSlot !== undefined && current.timeSlot !== original?.timeSlot) {
            regUpdatePayload.timeSlot = current.timeSlot;
          }
          if (current.status !== undefined && current.status !== original?.status) {
            regUpdatePayload.status = current.status;
            if (current.status === 'completed') {
              regUpdatePayload.checkedOut = true;
              regUpdatePayload.checkedOutAt = serverTimestamp();
              regUpdatePayload.queueStatus = 'completed';
            } else if (current.status === 'checked-in') {
              regUpdatePayload.checkedOut = false;
              regUpdatePayload.checkedOutAt = null;
              regUpdatePayload.completedAt = null;
              regUpdatePayload.calledAt = null;
              regUpdatePayload.queueStatus = 'waiting';
              regUpdatePayload.currentChannelName = null;
            } else if (current.status === 'registered') {
              regUpdatePayload.checkedIn = false;
              regUpdatePayload.checkedInAt = null;
              regUpdatePayload.checkedOut = false;
              regUpdatePayload.checkedOutAt = null;
              regUpdatePayload.completedAt = null;
              regUpdatePayload.interviewedAt = null;
              regUpdatePayload.calledAt = null;
              regUpdatePayload.queueStatus = null;
              regUpdatePayload.currentChannelName = null;
            }
          }
          if (current.displayQueueNumber !== undefined && current.displayQueueNumber !== original?.displayQueueNumber) {
            regUpdatePayload.displayQueueNumber = current.displayQueueNumber.trim();
          }
          if (current.certificateUrl !== undefined && current.certificateUrl !== original?.certificateUrl) {
            regUpdatePayload.certificateUrl = current.certificateUrl.trim();
          }
          if (current.certificateApproved !== undefined && current.certificateApproved !== original?.certificateApproved) {
            regUpdatePayload.certificateApproved = Boolean(current.certificateApproved);
          }

          // Identity sync to studentProfiles if identity fields changed
          const hasIdentityChange =
            (regUpdatePayload.fullName !== undefined) ||
            (regUpdatePayload.fullNameEn !== undefined) ||
            (regUpdatePayload.studentId !== undefined) ||
            (regUpdatePayload.nationalId !== undefined);

          const targetNationalId = current.nationalId || reg.nationalId;
          if (hasIdentityChange && targetNationalId) {
            const q = query(collection(db, 'studentProfiles'), where('nationalId', '==', targetNationalId), limit(1));
            const snapshot = await getDocs(q);

            if (!snapshot.empty) {
              const profileDoc = snapshot.docs[0];
              const profileUpdates = { updatedAt: serverTimestamp() };
              if (regUpdatePayload.fullName !== undefined) profileUpdates.fullName = regUpdatePayload.fullName;
              if (regUpdatePayload.fullNameEn !== undefined) profileUpdates.fullNameEn = regUpdatePayload.fullNameEn;
              if (regUpdatePayload.studentId !== undefined) profileUpdates.studentId = regUpdatePayload.studentId;
              if (regUpdatePayload.nationalId !== undefined) profileUpdates.nationalId = regUpdatePayload.nationalId;
              batch.update(doc(db, 'studentProfiles', profileDoc.id), profileUpdates);
            }
          }

          if (Object.keys(regUpdatePayload).length > 0) {
            regUpdatePayload.updatedAt = serverTimestamp();
            batch.update(doc(db, 'registrations', reg.id), regUpdatePayload);
          }
        }

        await batch.commit();
      }

      setMessage(`✅ บันทึกข้อมูลสำเร็จ (${dirtyRegistrants.length} รายการ)!`);
      setIsEditMode(false);
      fetchData();
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      console.error("Update error:", error);
      setMessage(`เกิดข้อผิดพลาด: ${error.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancelAll = () => {
    setEditStates(originalEditStates);
    setIsEditMode(false);
  };

  const handleSaveCertModal = async () => {
    if (!certModal.regId) return;
    try {
      const cleanUrl = certModal.url ? certModal.url.trim() : null;
      await updateDoc(doc(db, 'registrations', certModal.regId), {
        certificateUrl: cleanUrl
      });
      showToast({ message: 'บันทึกลิงก์เกียรติบัตรเรียบร้อยแล้ว', type: 'success' });
      setCertModal({ isOpen: false, regId: null, studentName: '', url: '' });
      fetchData();
    } catch (err) {
      showAlert({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'error' });
    }
  };

  const handleToggleCertificateApproved = async (regId, currentVal) => {
    try {
      const newVal = !currentVal;
      setRegistrants(prev => prev.map(r => r.id === regId ? { ...r, certificateApproved: newVal } : r));
      setEditStates(prev => ({
        ...prev,
        [regId]: { ...(prev[regId] || {}), certificateApproved: newVal }
      }));
      await updateDoc(doc(db, 'registrations', regId), {
        certificateApproved: newVal
      });
      showToast({
        message: newVal ? 'อนุมัติเกียรติบัตรแล้ว (เปิดปุ่มให้นักเรียน)' : 'ยกเลิกสิทธิ์เกียรติบัตรแล้ว',
        type: 'success'
      });
    } catch (err) {
      console.error('Toggle cert approved error:', err);
      showAlert({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'error' });
      fetchData();
    }
  };

  const handleBatchToggleCertificate = async (approved) => {
    if (selectedIds.length === 0) return;
    setIsLoading(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < selectedIds.length; i += chunkSize) {
        const batch = writeBatch(db);
        const chunk = selectedIds.slice(i, i + chunkSize);
        chunk.forEach(id => batch.update(doc(db, 'registrations', id), { certificateApproved: approved }));
        await batch.commit();
      }
      setRegistrants(prev => prev.map(r => selectedIds.includes(r.id) ? { ...r, certificateApproved: approved } : r));
      setEditStates(prev => {
        const updated = { ...prev };
        selectedIds.forEach(id => {
          if (updated[id]) updated[id] = { ...updated[id], certificateApproved: approved };
        });
        return updated;
      });
      showToast({
        message: approved
          ? `อนุมัติเกียรติบัตร ${selectedIds.length} รายการเรียบร้อยแล้ว`
          : `ยกเลิกการอนุมัติเกียรติบัตร ${selectedIds.length} รายการเรียบร้อยแล้ว`,
        type: 'success'
      });
      setSelectedIds([]);
    } catch (err) {
      console.error('Batch cert approved error:', err);
      showAlert({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleToggleStationForReg = async (reg, station) => {
    if (!reg || !station) return;
    try {
      const regRef = doc(db, 'registrations', reg.id);
      const passedStations = { ...(reg.passedStations || {}) };
      const wasPassed = Boolean(passedStations[station.id]?.passed);

      if (wasPassed) {
        delete passedStations[station.id];
      } else {
        passedStations[station.id] = {
          passed: true,
          timestamp: new Date().toISOString(),
          stationName: station.name,
          by: 'Admin'
        };
      }

      const allStations = activity?.stations || [];
      const totalCount = allStations.length;
      const completedCount = allStations.filter(s => passedStations[s.id]?.passed).length;
      const completedAllStations = totalCount > 0 && completedCount === totalCount;

      const updatePayload = {
        passedStations,
        completedAllStations
      };

      await updateDoc(regRef, updatePayload);

      setRegistrants(prev => prev.map(r => r.id === reg.id ? {
        ...r,
        passedStations,
        completedAllStations
      } : r));

      setStationModalReg(prev => prev && prev.id === reg.id ? {
        ...prev,
        passedStations,
        completedAllStations
      } : prev);
    } catch (err) {
      console.error('Error toggling station status:', err);
      showAlert({ title: 'เกิดข้อผิดพลาด', message: 'ไม่สามารถบันทึกสถานะฐานกิจกรรมได้: ' + err.message, type: 'error' });
    }
  };

  const handleBatchSetAllStations = async (reg, markPassed) => {
    if (!reg) return;
    try {
      const regRef = doc(db, 'registrations', reg.id);
      const allStations = activity?.stations || [];
      let passedStations = {};

      if (markPassed) {
        allStations.forEach(s => {
          passedStations[s.id] = {
            passed: true,
            timestamp: new Date().toISOString(),
            stationName: s.name,
            by: 'Admin'
          };
        });
      }

      const completedAllStations = markPassed && allStations.length > 0;
      const updatePayload = {
        passedStations,
        completedAllStations
      };

      await updateDoc(regRef, updatePayload);

      setRegistrants(prev => prev.map(r => r.id === reg.id ? {
        ...r,
        passedStations,
        completedAllStations
      } : r));

      setStationModalReg(prev => prev && prev.id === reg.id ? {
        ...prev,
        passedStations,
        completedAllStations
      } : prev);
    } catch (err) {
      console.error('Error batch setting stations:', err);
      showAlert({ title: 'เกิดข้อผิดพลาด', message: 'ไม่สามารถบันทึกสถานะฐานกิจกรรมได้: ' + err.message, type: 'error' });
    }
  };

  const handleSyncEnglishNamesFromProfiles = async () => {
    setIsSyncingProfiles(true);
    setMessage('กำลังดึงชื่อภาษาอังกฤษจากโปรไฟล์นักเรียน (studentProfiles)...');
    try {
      const updates = [];

      for (const reg of registrants) {
        if (!reg.nationalId) continue;
        const cleanNat = String(reg.nationalId).replace(/\D/g, '');
        if (cleanNat.length !== 13) continue;

        const q = query(collection(db, 'studentProfiles'), where('nationalId', '==', cleanNat), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          const profileData = snap.docs[0].data();
          const profileNameEn = profileData.fullNameEn ? profileData.fullNameEn.trim().toUpperCase() : null;
          
          if (profileNameEn && reg.fullNameEn !== profileNameEn) {
            updates.push({ regId: reg.id, fullNameEn: profileNameEn });
          }
        }
      }

      // Batch commit in chunks of 400
      let syncedCount = 0;
      for (let i = 0; i < updates.length; i += 400) {
        const chunk = updates.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach(u => {
          batch.update(doc(db, 'registrations', u.regId), { fullNameEn: u.fullNameEn });
        });
        await batch.commit();
        syncedCount += chunk.length;
      }

      if (syncedCount > 0) {
        setMessage(`✅ ดึงชื่อภาษาอังกฤษจากโปรไฟล์สำเร็จ ${syncedCount} รายการ!`);
        showToast({ message: `ดึงชื่อภาษาอังกฤษสำเร็จ ${syncedCount} รายการ`, type: 'success' });
        await fetchData();
      } else {
        setMessage('ℹ️ ข้อมูลชื่อภาษาอังกฤษตรงตามโปรไฟล์ทั้งหมดแล้ว (ไม่มีรายการใหม่อัปเดต)');
        showToast({ message: 'ข้อมูลชื่อภาษาอังกฤษตรงตามโปรไฟล์ทั้งหมดแล้ว', type: 'info' });
      }
      setTimeout(() => setMessage(''), 4000);
    } catch (err) {
      console.error('Sync English names error:', err);
      setMessage(`❌ เกิดข้อผิดพลาดในการดึงข้อมูล: ${err.message}`);
      showAlert({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'error' });
    } finally {
      setIsSyncingProfiles(false);
    }
  };

  const handleAddParticipant = async (e) => {
    e.preventDefault();
    const { fullName, fullNameEn, nationalId, course, quota, writtenExamScore, timeSlot, studentId, displayQueueNumber, certificateUrl } = form;
    const cleanNat = String(nationalId || '').replace(/\D/g, '');
    const cleanFullNameEn = fullNameEn ? fullNameEn.trim().toUpperCase() : null;

    if (!fullName || !cleanNat || (activity?.type === 'queue' && (!course || !timeSlot))) {
      setMessage('กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน');
      return;
    }

    if (cleanNat.length !== 13) {
      setMessage('❌ เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลักเท่านั้น');
      return;
    }

    try {
      const qDuplicate = query(
        collection(db, 'registrations'),
        where('activityId', '==', activityId),
        where('nationalId', '==', cleanNat)
      );
      const duplicateSnapshot = await getDocs(qDuplicate);

      if (!duplicateSnapshot.empty) {
        setMessage('❌ ไม่สามารถลงทะเบียนได้: เลขบัตรประชาชนนี้ได้ลงทะเบียนในกิจกรรมนี้ไปแล้ว');
        return;
      }

      const batch = writeBatch(db);
      let lineUserIdToUse = null;

      const q = query(collection(db, 'studentProfiles'), where('nationalId', '==', cleanNat), limit(1));
      const snapshot = await getDocs(q);

      if (!snapshot.empty) {
        const profileDoc = snapshot.docs[0];
        lineUserIdToUse = profileDoc.data().lineUserId;
        batch.update(doc(db, 'studentProfiles', profileDoc.id), {
          fullName,
          fullNameEn: cleanFullNameEn || profileDoc.data().fullNameEn || null,
          studentId: studentId || profileDoc.data().studentId,
          nationalId: cleanNat,
          updatedAt: serverTimestamp()
        });
      } else {
        const newProfileRef = doc(collection(db, 'studentProfiles'));
        batch.set(newProfileRef, {
          fullName,
          fullNameEn: cleanFullNameEn,
          studentId: studentId || '',
          nationalId: cleanNat,
          lineUserId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          importedFrom: 'admin_manual_add'
        });
      }

      const newRegRef = doc(collection(db, 'registrations'));
      batch.set(newRegRef, {
        activityId,
        courseId: activity?.courseId || null,
        fullName,
        fullNameEn: cleanFullNameEn,
        studentId: studentId || null,
        nationalId: cleanNat,
        course: course || null,
        quota: quota || null,
        writtenExamScore: writtenExamScore && String(writtenExamScore).trim() !== '' ? String(writtenExamScore).trim() : null,
        timeSlot: timeSlot || null,
        status: form.status || 'registered',
        registeredBy: 'admin_manual_add',
        registeredAt: serverTimestamp(),
        lineUserId: lineUserIdToUse,
        displayQueueNumber: displayQueueNumber || null,
        certificateApproved: false,
        certificateUrl: certificateUrl ? certificateUrl.trim() : null,
      });

      await batch.commit();

      setMessage('✅ เพิ่มรายชื่อสำเร็จ!');
      setForm({ fullName: '', fullNameEn: '', studentId: '', nationalId: '', course: '', quota: '', writtenExamScore: '', timeSlot: '', displayQueueNumber: '', certificateUrl: '', status: 'registered' });
      fetchData();
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setMessage(`❌ เกิดข้อผิดพลาด: ${error.message}`);
    }
  };

  const handleDeleteRegistrant = (registrantId) => {
    setConfirmModal({
      isOpen: true,
      title: 'ยืนยันการลบข้อมูล',
      message: 'คุณแน่ใจหรือไม่ว่าต้องการลบข้อมูลนี้?',
      type: 'danger',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'registrations', registrantId));
          setMessage('✅ ลบข้อมูลสำเร็จ');
          fetchData();
          setTimeout(() => setMessage(''), 3000);
        } catch (error) {
          setMessage(`❌ เกิดข้อผิดพลาดในการลบ: ${error.message}`);
        }
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const handleToggleSelect = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.length === sortedRegistrants.length && sortedRegistrants.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(sortedRegistrants.map(r => r.id));
    }
  };

  const handleDeleteSelected = () => {
    if (selectedIds.length === 0) return;
    const count = selectedIds.length;
    setConfirmModal({
      isOpen: true,
      title: `ยืนยันการลบ ${count} รายการ`,
      message: `คุณแน่ใจหรือไม่ว่าต้องการลบรายชื่อที่เลือกทั้งหมดจำนวน ${count} รายการ? การกระทำนี้ไม่สามารถกู้คืนได้`,
      type: 'danger',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
        setIsLoading(true);
        setMessage(`กำลังลบ ${count} รายการ...`);
        try {
          const chunkSize = 400;
          for (let i = 0; i < selectedIds.length; i += chunkSize) {
            const batch = writeBatch(db);
            const chunk = selectedIds.slice(i, i + chunkSize);
            chunk.forEach(id => batch.delete(doc(db, 'registrations', id)));
            await batch.commit();
          }
          setMessage(`✅ ลบข้อมูลที่เลือกจำนวน ${count} รายการสำเร็จ`);
          setSelectedIds([]);
          fetchData();
          setTimeout(() => setMessage(''), 3000);
        } catch (error) {
          setMessage(`❌ เกิดข้อผิดพลาดในการลบ: ${error.message}`);
        } finally {
          setIsLoading(false);
        }
      }
    });
  };

  const handleDeleteAll = () => {
    setConfirmModal({
      isOpen: true,
      title: 'ยืนยันการลบข้อมูลทั้งหมด',
      message: 'คุณแน่ใจหรือไม่ว่าต้องการลบข้อมูลทั้งหมดสำหรับกิจกรรมนี้? การกระทำนี้ไม่สามารถกู้คืนได้',
      type: 'danger',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
        setIsLoading(true);
        setMessage('กำลังลบข้อมูลทั้งหมด...');
        try {
          const q = query(collection(db, 'registrations'), where('activityId', '==', activityId));
          const snapshot = await getDocs(q);
          if (snapshot.empty) {
            setMessage('ไม่มีข้อมูลให้ลบ');
            setIsLoading(false);
            setTimeout(() => setMessage(''), 3000);
            return;
          }

          const docs = snapshot.docs;
          const chunkSize = 400;
          for (let i = 0; i < docs.length; i += chunkSize) {
            const batch = writeBatch(db);
            const chunk = docs.slice(i, i + chunkSize);
            chunk.forEach(d => batch.delete(doc(db, 'registrations', d.id)));
            await batch.commit();
          }

          setMessage('✅ ลบข้อมูลทั้งหมดสำเร็จ');
          setSelectedIds([]);
          fetchData();
          setTimeout(() => setMessage(''), 3000);
        } catch (error) {
          setMessage(`❌ เกิดข้อผิดพลาดในการลบทั้งหมด: ${error.message}`);
        } finally {
          setIsLoading(false);
        }
      }
    });
  };

  const handleAutoAssign = () => {
    let zoneDetailsText = '';
    if (activity?.type === 'exam') {
      const config = activity.examConfig || {};
      const zoneCount = Number(config.zoneCount || 4);
      const rows = Number(config.rows || 10);
      const cols = Number(config.cols || 10);
      const seatsPerZone = rows * cols;
      const labelFormat = config.labelFormat || 'numberOnly';

      let zones = [];
      if (Array.isArray(config.zones) && config.zones.length > 0 && typeof config.zones[0] === 'object') {
        zones = config.zones.map((z, i) => {
          const startNum = z.startNumber !== undefined ? Number(z.startNumber) : (i * seatsPerZone) + 1;
          return {
            name: z.name || String(i + 1),
            startNumber: startNum,
            endNumber: z.endNumber !== undefined ? Number(z.endNumber) : startNum + seatsPerZone - 1
          };
        });
      } else {
        zones = Array.from({ length: zoneCount }, (_, i) => {
          const startNum = (i * seatsPerZone) + 1;
          return {
            name: String(i + 1),
            startNumber: startNum,
            endNumber: startNum + seatsPerZone - 1
          };
        });
      }

      zoneDetailsText = zones.map(z => `  • โซน ${z.name}: ${formatSeatLabel(z.name, z.startNumber, labelFormat)} - ${formatSeatLabel(z.name, z.endNumber, labelFormat)} (${seatsPerZone} ที่นั่ง)`).join('\n');
    }

    setConfirmModal({
      isOpen: true,
      title: 'ยืนยันการจัดที่นั่งอัตโนมัติ',
      message: `คุณต้องการจัดที่นั่งอัตโนมัติให้นักเรียนทั้งหมด ${registrants.length} คน ใช่หรือไม่?${zoneDetailsText ? '\n\nช่วงเลขที่นั่งแต่ละโซน:\n' + zoneDetailsText : ''}\n\n* ข้อมูลเลขที่นั่งเดิมจะถูกเขียนทับ`,
      type: 'warning',
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
        setIsLoading(true);
        setMessage('กำลังจัดที่นั่ง...');

        try {
          const sortedList = [...registrants].sort((a, b) => {
            if (sortConfig.key === 'importOrder') {
              const valA = a.importOrder !== undefined ? a.importOrder : 999999;
              const valB = b.importOrder !== undefined ? b.importOrder : 999999;
              return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
            }

            const valA = (a[sortConfig.key] || '').toString().toLowerCase();
            const valB = (b[sortConfig.key] || '').toString().toLowerCase();

            if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
            if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
          });

          const batch = writeBatch(db);
          const updates = [];
          let currentSeatIndex = 0;

          if (activity?.type === 'exam') {
            const config = activity.examConfig || {};
            const zoneCount = Number(config.zoneCount || 4);
            const rows = Number(config.rows || 10);
            const cols = Number(config.cols || 10);
            const seatsPerZone = rows * cols;
            const labelFormat = config.labelFormat || (config.zones?.[0]?.name && /^[A-Za-z]+$/.test(config.zones[0].name) ? 'withZone' : 'numberOnly');

            let zones = [];
            if (Array.isArray(config.zones) && config.zones.length > 0 && typeof config.zones[0] === 'object') {
              zones = config.zones.map((z, i) => {
                const startNum = z.startNumber !== undefined ? Number(z.startNumber) : (i * seatsPerZone) + 1;
                return {
                  name: z.name || String(i + 1),
                  startNumber: startNum,
                  endNumber: z.endNumber !== undefined ? Number(z.endNumber) : startNum + seatsPerZone - 1
                };
              });
            } else {
              const isAlpha = Array.isArray(config.zones) && typeof config.zones[0] === 'string';
              zones = Array.from({ length: zoneCount }, (_, i) => {
                const startNum = (i * seatsPerZone) + 1;
                return {
                  name: isAlpha ? config.zones[i] : String(i + 1),
                  startNumber: startNum,
                  endNumber: startNum + seatsPerZone - 1
                };
              });
            }

            const availableSeats = [];
            zones.forEach(z => {
              for (let s = 0; s < seatsPerZone; s++) {
                const runningNumber = z.startNumber + s;
                const seatLabel = formatSeatLabel(z.name, runningNumber, labelFormat);
                availableSeats.push(seatLabel);
              }
            });

            for (const reg of sortedList) {
              if (currentSeatIndex >= availableSeats.length) break;
              const seatLabel = availableSeats[currentSeatIndex];

              const regRef = doc(db, 'registrations', reg.id);
              batch.update(regRef, { seatNumber: seatLabel });

              updates.push({ id: reg.id, seatNumber: seatLabel });
              currentSeatIndex++;
            }
          } else if (activity?.type === 'graduation') {
            const tConfig = activity.theaterConfig || {};
            const studentRows = tConfig.studentRows !== undefined ? Number(tConfig.studentRows) : 18;
            const seatsPerRow = tConfig.seatsPerRow !== undefined ? Number(tConfig.seatsPerRow) : 10;
            const ajInterval = tConfig.ajInterval !== undefined ? Number(tConfig.ajInterval) : 3;
            const ajRowsCustom = tConfig.ajRowsCustom || '';

            let targetAjRows = [];
            if (ajRowsCustom && ajRowsCustom.trim()) {
              targetAjRows = ajRowsCustom
                .split(',')
                .map(s => parseInt(s.trim(), 10))
                .filter(n => !isNaN(n) && n >= 1 && n <= studentRows);
            } else if (ajInterval > 0) {
              for (let r = 1; r <= studentRows; r += ajInterval) {
                targetAjRows.push(r);
              }
            }

            const ajSeatsSet = new Set();
            targetAjRows.forEach(r => {
              ajSeatsSet.add(`A${r}-1`);
              ajSeatsSet.add(`B${r}-${seatsPerRow}`);
            });

            const availableSeats = [];
            for (let s = 1; s <= studentRows; s++) {
              for (let col = 1; col <= seatsPerRow; col++) {
                const seatLabel = `A${s}-${col}`;
                if (!ajSeatsSet.has(seatLabel)) availableSeats.push(seatLabel);
              }
              for (let col = 1; col <= seatsPerRow; col++) {
                const seatLabel = `B${s}-${col}`;
                if (!ajSeatsSet.has(seatLabel)) availableSeats.push(seatLabel);
              }
            }

            for (const reg of sortedList) {
              if (currentSeatIndex >= availableSeats.length) break;
              const seatLabel = availableSeats[currentSeatIndex];

              const regRef = doc(db, 'registrations', reg.id);
              batch.update(regRef, { seatNumber: seatLabel });

              updates.push({ id: reg.id, seatNumber: seatLabel });
              currentSeatIndex++;
            }
          }

          await batch.commit();

          setMessage(`✅ จัดที่นั่งสำเร็จสำหรับ ${updates.length} คน`);
          fetchData();
          setTimeout(() => setMessage(''), 3000);

        } catch (error) {
          console.error("Auto assign error:", error);
          setMessage(`เกิดข้อผิดพลาด: ${error.message}`);
        } finally {
          setIsLoading(false);
        }
      }
    });
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => header.replace(/^\uFEFF/, '').trim(),
      complete: async (results) => {
        const detectFieldFromHeader = (header) => {
          if (!header) return '';
          const raw = String(header).replace(/^\uFEFF/, '').trim();
          const clean = raw.toLowerCase().replace(/[\s\-_()（）[\]]/g, '');

          // Full Name Thai
          if (
            raw === 'ชื่อ-สกุล' || raw === 'ชื่อ-นามสกุล' || raw === 'ชื่อ-สกุล (ไทย)' ||
            raw === 'ชื่อ-นามสกุล (ไทย)' || raw === 'ชื่อ - สกุล (ไทย)' || raw === 'ชื่อ - นามสกุล (ไทย)' ||
            clean === 'ชื่อสกุล' || clean === 'ชื่อนามสกุล' || clean === 'ชื่อสกุลไทย' || clean === 'ชื่อนามสกุลไทย' ||
            clean === 'ชื่อ' || clean === 'ชื่อผู้สมัคร' || clean === 'ชื่อผู้ลงทะเบียน' || clean === 'ชื่อนักเรียน' ||
            clean === 'fullname' || clean === 'name' || clean === 'studentname' || clean === 'applicantname'
          ) {
            return 'fullName';
          }

          // Full Name English
          if (
            raw.toUpperCase().includes('ENG') || clean.includes('english') || clean.includes('eng') ||
            clean === 'namesurname' || clean === 'namesuername' || clean === 'firstnamelastname' ||
            clean === 'fullnameen' || clean === 'nameen' || clean === 'englishname' ||
            clean === 'ชื่อภาษาอังกฤษ' || clean === 'ชื่ออังกฤษ' || clean === 'ชื่อสกุลอังกฤษ' || clean === 'ชื่อนามสกุลอังกฤษ'
          ) {
            return 'fullNameEn';
          }

          // National ID
          if (
            clean.includes('บัตรประชาชน') || clean.includes('ประจำตัวประชาชน') || clean.includes('บัตรปชช') ||
            clean === 'เลขบัตร' || clean === 'รหัสบัตรประชาชน' || clean === 'เลขประจำตัว' ||
            clean === 'nationalid' || clean === 'citizenid' || clean === 'idcard' || clean === 'national_id' ||
            clean === 'citizen_id' || clean === 'id' || clean === 'identificationnumber'
          ) {
            return 'nationalId';
          }

          // Student ID
          if (
            clean.includes('รหัสผู้สมัคร') || clean.includes('รหัสนักเรียน') || clean.includes('รหัสนักศึกษา') ||
            clean === 'รหัส' || clean === 'studentid' || clean === 'applicantid' || clean === 'student_id' ||
            clean === 'applicant_id' || clean === 'stdid'
          ) {
            return 'studentId';
          }

          // Course / Major
          if (
            clean === 'หลักสูตร' || clean === 'สาขา' || clean === 'สาขาวิชา' || clean === 'แผนการเรียน' ||
            clean === 'course' || clean === 'major' || clean === 'program'
          ) {
            return 'course';
          }

          // Type / Quota
          if (
            clean.includes('โควตา') || clean.includes('โควต้า') || clean === 'ประเภทโควตา' || clean === 'ประเภท' || clean === 'ประเภทผู้สมัคร' || clean === 'quota' || clean === 'applicanttype'
          ) {
            return 'quota';
          }

          // Written Exam Notes
          if (
            clean.includes('ข้อเสนอแนะข้อเขียน') || clean === 'writtenexamnotes' || clean === 'examnotes'
          ) {
            return 'writtenExamNotes';
          }

          // Written Exam Max Total
          if (
            clean.includes('คะแนนเต็มสอบข้อเขียน') || clean.includes('คะแนนเต็มข้อเขียน') ||
            clean === 'writtenexammaxtotal' || clean === 'writtenexammaxtotalscore'
          ) {
            return 'writtenExamMaxTotal';
          }

          // Written Exam Status (ignore on import, derived from scores)
          if (
            clean.includes('สถานะสอบข้อเขียน') || clean.includes('สถานะข้อเขียน') || clean === 'writtenexamstatus'
          ) {
            return 'writtenExamStatus';
          }

          // Written Exam Score (Total)
          if (
            !raw.startsWith('[ข้อเขียน]') && (
              clean.includes('คะแนนสอบข้อเขียน') || clean.includes('คะแนนข้อเขียน') || clean === 'ข้อเขียน' ||
              clean === 'writtenexamscore' || clean === 'writtenexamtotal' || clean === 'writtenexamtotalscore' ||
              clean === 'examscore' || clean === 'writtenscore'
            )
          ) {
            return 'writtenExamScore';
          }

          // Seat Number
          if (
            clean.includes('ที่นั่ง') || clean === 'เลขที่นั่ง' || clean === 'seat' || clean === 'seatnumber' || clean === 'seatno'
          ) {
            return 'seatNumber';
          }

          // Time Slot
          if (
            clean.includes('ช่วงเวลา') || clean.includes('รอบเวลา') || clean === 'เวลา' || clean === 'รอบ' ||
            clean === 'timeslot' || clean === 'time' || clean === 'slot'
          ) {
            return 'timeSlot';
          }

          // Queue Number
          if (
            clean.includes('คิว') || clean === 'เลขคิว' || clean === 'ลำดับคิว' ||
            clean === 'displayqueuenumber' || clean === 'queue' || clean === 'queuenumber' || clean === 'queueno'
          ) {
            return 'displayQueueNumber';
          }

          // Status
          if (
            clean === 'สถานะ' || clean === 'สถานะผู้สมัคร' || clean === 'status'
          ) {
            return 'status';
          }

          // Certificate Approved
          if (
            clean.includes('สิทธิ์เกียรติบัตร') || clean.includes('อนุมัติเกียรติบัตร') ||
            clean.includes('สถานะเกียรติบัตร') || clean.includes('รับเกียรติบัตร') ||
            clean === 'certificateapproved' || clean === 'certapproved' || clean === 'iscertified'
          ) {
            return 'certificateApproved';
          }

          // Certificate URL
          if (
            clean.includes('ลิงก์เกียรติบัตร') || clean.includes('ลิงค์เกียรติบัตร') ||
            clean === 'เกียรติบัตร' || clean === 'certificateurl' || clean === 'certurl' || clean === 'certificate'
          ) {
            return 'certificateUrl';
          }

          return raw;
        };

        const normalizeImportStatus = (rawStatus) => {
          if (!rawStatus) return 'registered';
          const s = String(rawStatus).trim().toLowerCase();
          if (s === 'registered' || s === 'ลงทะเบียนแล้ว' || s === 'รอเช็คอิน' || s === 'ยังไม่เช็คอิน') {
            return 'registered';
          }
          if (s === 'checked-in' || s === 'เช็คอินแล้ว' || s === 'เช็คอิน') {
            return 'checked-in';
          }
          if (s === 'calling' || s === 'กำลังเรียก') {
            return 'calling';
          }
          if (s === 'called' || s === 'เรียกคิวแล้ว') {
            return 'called';
          }
          if (s === 'interviewing' || s === 'serving' || s === 'สอบสัมภาษณ์') {
            return 'interviewing';
          }
          if (s === 'completed' || s === 'สำเร็จแล้ว' || s === 'จบกิจกรรมแล้ว') {
            return 'completed';
          }
          if (s === 'waitlisted' || s === 'รอคิว') {
            return 'waitlisted';
          }
          if (s === 'cancelled' || s === 'ยกเลิกแล้ว') {
            return 'cancelled';
          }
          if (s === 'absent' || s === 'ไม่มารายงานตัว') {
            return 'absent';
          }
          if (s === 'skipped' || s === 'ข้ามคิว') {
            return 'skipped';
          }
          return s;
        };

        const normalizeApproved = (val) => {
          if (val === true || val === 1) return true;
          if (!val) return false;
          const s = String(val).trim().toLowerCase();
          return s === 'true' || s === '1' || s === 'อนุมัติ' || s === 'yes' || s === 'ผ่าน' || s === 'เปิด' || s === 'y';
        };

        const cleanCsvVal = (val) => {
          if (val === undefined || val === null) return '';
          const s = String(val).trim();
          return s === '-' ? '' : s;
        };

        const parseWrittenSubjectHeader = (header) => {
          const raw = String(header || '').replace(/^\uFEFF/, '').trim();
          const match = raw.match(/^\[ข้อเขียน\]\s*(.+?)(?:\s*\(เต็ม\s*([0-9.]+)\))?$/i);
          if (!match) return null;
          const name = match[1].trim();
          const maxScore = match[2] !== undefined ? Number(match[2]) : null;
          if (!name) return null;
          return { name, maxScore: maxScore !== null && !isNaN(maxScore) ? maxScore : null };
        };

        const activitySubjectList = activity?.writtenExamConfig?.subjects || activity?.writtenExamSubjects || [];
        const activitySubjectByName = new Map();
        activitySubjectList.forEach(sub => {
          if (sub?.name) {
            activitySubjectByName.set(String(sub.name).trim().toLowerCase(), sub);
          }
        });

        const mappedData = results.data.map(row => {
          const newRow = {};
          const parsedWrittenSubjects = [];
          Object.keys(row).forEach((key, colIdx) => {
            const cleanKey = key.replace(/^\uFEFF/, '').trim();
            const subjectMeta = parseWrittenSubjectHeader(cleanKey);
            if (subjectMeta) {
              const matchedActSub = activitySubjectByName.get(subjectMeta.name.toLowerCase());
              const maxScore = subjectMeta.maxScore !== null
                ? subjectMeta.maxScore
                : (matchedActSub?.maxScore !== undefined ? Number(matchedActSub.maxScore) : 100);
              const rawCell = cleanCsvVal(row[key]);
              const numericScore = rawCell !== '' && !isNaN(Number(rawCell)) ? Number(rawCell) : null;
              parsedWrittenSubjects.push({
                id: matchedActSub?.id || `subj_csv_${colIdx}`,
                name: matchedActSub?.name || subjectMeta.name,
                maxScore: isNaN(maxScore) ? 100 : maxScore,
                score: numericScore
              });
              return;
            }
            const engKey = detectFieldFromHeader(cleanKey);
            newRow[engKey] = row[key];
          });
          newRow._parsedWrittenSubjects = parsedWrittenSubjects;
          return newRow;
        });

        setMessage(`กำลังประมวลผลข้อมูล ${mappedData.length} รายการ...`);

        try {
          const batch = writeBatch(db);
          const existingNationalIds = new Set(registrants.map(r => r.nationalId));
          let addedCount = 0;
          let skippedDuplicateCount = 0;
          let invalidNatIdCount = 0;
          let missingRequiredCount = 0;
          const sampleIssues = [];

          for (let i = 0; i < mappedData.length; i++) {
            const reg = mappedData[i];

            // Normalize national ID (handling dashes, spaces, and Excel scientific notation e.g. 1.23457E+12)
            let rawNat = reg.nationalId !== undefined && reg.nationalId !== null ? String(reg.nationalId).trim() : '';
            if (rawNat.toLowerCase().includes('e+')) {
              try {
                rawNat = Number(rawNat).toLocaleString('fullwide', { useGrouping: false });
              } catch (e) {}
            }
            const cleanNat = rawNat.replace(/\D/g, '');

            const fullName = reg.fullName ? String(reg.fullName).trim() : '';
            const cleanFullNameEn = reg.fullNameEn ? String(reg.fullNameEn).trim().toUpperCase() : null;

            if (!fullName && !cleanNat) {
              // Completely empty row
              continue;
            }

            if (!fullName || !cleanNat) {
              missingRequiredCount++;
              if (sampleIssues.length < 3) {
                const missingWhat = !fullName ? 'ไม่มีชื่อ-สกุล' : 'ไม่มีเลขบัตรประชาชน';
                sampleIssues.push(`แถวที่ ${i + 1}: ${missingWhat}`);
              }
              continue;
            }

            if (cleanNat.length !== 13) {
              invalidNatIdCount++;
              if (sampleIssues.length < 3) {
                sampleIssues.push(`แถวที่ ${i + 1} (${fullName}): เลขบัตร ปชช. มี ${cleanNat.length} หลัก (ต้องครบ 13 หลัก)`);
              }
              continue;
            }

            if (existingNationalIds.has(cleanNat)) {
              skippedDuplicateCount++;
              continue;
            }
            existingNationalIds.add(cleanNat);

            let lineUserIdToUse = null;

            const q = query(collection(db, 'studentProfiles'), where('nationalId', '==', cleanNat), limit(1));
            const snapshot = await getDocs(q);

            if (!snapshot.empty) {
              const profileDoc = snapshot.docs[0];
              lineUserIdToUse = profileDoc.data().lineUserId;
              batch.update(doc(db, 'studentProfiles', profileDoc.id), {
                fullName,
                fullNameEn: cleanFullNameEn || profileDoc.data().fullNameEn || null,
                studentId: reg.studentId || profileDoc.data().studentId,
                updatedAt: serverTimestamp()
              });
            } else {
              const newProfileRef = doc(collection(db, 'studentProfiles'));
              batch.set(newProfileRef, {
                fullName,
                fullNameEn: cleanFullNameEn,
                studentId: reg.studentId || '',
                nationalId: cleanNat,
                lineUserId: '',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
                importedFrom: 'admin_csv_import'
              });
            }

            // Build written exam payload from per-subject columns ([ข้อเขียน] ...) and/or total score column
            const parsedSubs = Array.isArray(reg._parsedWrittenSubjects) ? reg._parsedWrittenSubjects : [];
            const hasAnySubjectScore = parsedSubs.some(s => s.score !== null && !isNaN(s.score));
            const rawWrittenTotal = cleanCsvVal(reg.writtenExamScore);
            const rawWrittenMax = cleanCsvVal(reg.writtenExamMaxTotal);
            const rawWrittenNotes = cleanCsvVal(reg.writtenExamNotes);

            let finalWrittenExamScore = null;
            let finalWrittenExamTotal = null;
            let finalWrittenExamMaxTotal = null;
            let finalWrittenExamSubjects = null;

            if (hasAnySubjectScore) {
              finalWrittenExamSubjects = parsedSubs.map(s => ({
                id: s.id,
                name: s.name,
                maxScore: Number(s.maxScore) || 100,
                score: s.score !== null && !isNaN(s.score) ? Number(s.score) : 0
              }));
              const sumScore = Math.round(finalWrittenExamSubjects.reduce((acc, s) => acc + (Number(s.score) || 0), 0) * 100) / 100;
              const sumMax = Math.round(finalWrittenExamSubjects.reduce((acc, s) => acc + (Number(s.maxScore) || 0), 0) * 100) / 100;
              finalWrittenExamTotal = sumScore;
              finalWrittenExamMaxTotal = sumMax;
              finalWrittenExamScore = sumScore;
            } else if (rawWrittenTotal !== '') {
              const numTotal = Number(rawWrittenTotal);
              finalWrittenExamScore = !isNaN(numTotal) ? numTotal : rawWrittenTotal;
              if (!isNaN(numTotal)) {
                finalWrittenExamTotal = numTotal;
                if (rawWrittenMax !== '' && !isNaN(Number(rawWrittenMax))) {
                  finalWrittenExamMaxTotal = Number(rawWrittenMax);
                }
              }
            }

            const newRegRef = doc(collection(db, 'registrations'));
            batch.set(newRegRef, {
              activityId,
              courseId: activity?.courseId || null,
              fullName,
              fullNameEn: cleanFullNameEn,
              studentId: cleanCsvVal(reg.studentId) || null,
              nationalId: cleanNat,
              course: cleanCsvVal(reg.course) || null,
              quota: cleanCsvVal(reg.quota) || null,
              writtenExamScore: finalWrittenExamScore,
              ...(finalWrittenExamTotal !== null ? { writtenExamTotal: finalWrittenExamTotal } : {}),
              ...(finalWrittenExamMaxTotal !== null ? { writtenExamMaxTotal: finalWrittenExamMaxTotal } : {}),
              ...(finalWrittenExamSubjects ? { writtenExamSubjects: finalWrittenExamSubjects } : {}),
              ...(rawWrittenNotes ? { writtenExamNotes: rawWrittenNotes } : {}),
              seatNumber: cleanCsvVal(reg.seatNumber) || null,
              timeSlot: cleanCsvVal(reg.timeSlot) || null,
              status: normalizeImportStatus(reg.status),
              registeredBy: 'admin_csv_import',
              registeredAt: serverTimestamp(),
              lineUserId: lineUserIdToUse,
              displayQueueNumber: cleanCsvVal(reg.displayQueueNumber) || null,
              certificateApproved: normalizeApproved(reg.certificateApproved),
              certificateUrl: cleanCsvVal(reg.certificateUrl) || null,
              importOrder: i,
            });
            addedCount++;
          }

          if (addedCount > 0) {
            await batch.commit();
            let msg = `✅ นำเข้าข้อมูลสำเร็จ ${addedCount} รายการ!`;
            if (skippedDuplicateCount > 0) msg += ` (ข้ามที่ซ้ำในกิจกรรม ${skippedDuplicateCount} รายการ)`;
            if (invalidNatIdCount > 0) msg += ` (ข้ามเลขบัตรไม่ครบ 13 หลัก ${invalidNatIdCount} รายการ)`;
            if (missingRequiredCount > 0) msg += ` (ข้ามข้อมูลไม่สมบูรณ์ ${missingRequiredCount} รายการ)`;
            setMessage(msg);
            showToast({ message: `นำเข้าข้อมูล ${addedCount} รายการสำเร็จ`, type: 'success' });
            await fetchData();
            setTimeout(() => setMessage(''), 5000);
          } else {
            let errorMsg = '❌ ไม่พบข้อมูลที่สามารถนำเข้าได้';
            if (sampleIssues.length > 0) {
              errorMsg += `: ${sampleIssues.join(' | ')}`;
            } else if (skippedDuplicateCount > 0) {
              errorMsg += `: เลขบัตรประชาชนซ้ำกับผู้ที่มีรายชื่อในกิจกรรมนี้แล้วทั้งหมด (${skippedDuplicateCount} รายการ)`;
            } else {
              const headersFound = Object.keys(mappedData[0] || {}).filter(k => k !== 'index').join(', ');
              errorMsg += `: กรุณาตรวจสอบหัวตาราง CSV (หัวตารางที่อ่านได้: ${headersFound || 'ไม่พบคอลัมน์'})`;
            }
            setMessage(errorMsg);
            showAlert({ title: 'นำเข้าข้อมูลไม่สำเร็จ', message: errorMsg, type: 'error' });
          }
        } catch (error) {
          setMessage(`❌ เกิดข้อผิดพลาดในการนำเข้า: ${error.message}`);
          showAlert({ title: 'เกิดข้อผิดพลาดในการนำเข้า', message: error.message, type: 'error' });
        } finally {
          if (e?.target) e.target.value = '';
        }
      },
      error: (error) => {
        setMessage(`❌ เกิดข้อผิดพลาดในการอ่านไฟล์ CSV: ${error.message}`);
        showAlert({ title: 'ข้อผิดพลาดในการอ่านไฟล์', message: error.message, type: 'error' });
        if (e?.target) e.target.value = '';
      }
    });
  };

  const isQueueType = activity?.type === 'queue' || activity?.type === 'interview';
  const isSeatType = activity?.type === 'exam' || activity?.type === 'graduation';
  const isGeneralEvent = !isQueueType && !isSeatType;
  const quotaOptions = activity?.scoringConfig?.quotaCriteriaList || [];

  const hasStations = Boolean(activity?.enableStations && (activity?.stations?.length || 0) > 0);
  const hasCertificate = activity?.enableCertificate !== undefined
    ? Boolean(activity.enableCertificate && activity?.enablePostActivity !== false)
    : Boolean(activity?.enablePostActivity !== false && (activity?.certificateTemplateUrl || activity?.certificateMode === 'individual_link'));

  // Written Exam System Status (from dedicated toggle or smart backwards compatibility)
  const hasWrittenExam = Boolean(
    activity?.enableWrittenExam !== undefined
      ? activity.enableWrittenExam
      : (
          activity?.type === 'exam' ||
          (Array.isArray(activity?.writtenExamSubjects) && activity.writtenExamSubjects.length > 0) ||
          (Array.isArray(activity?.writtenExamConfig?.subjects) && activity.writtenExamConfig.subjects.length > 0) ||
          (isQueueType && registrants.some(r => r.writtenExamScore || r.writtenExamTotal || (Array.isArray(r.writtenExamSubjects) && r.writtenExamSubjects.length > 0)))
        )
  );

  // Written Exam Helpers for Table & Export
  const hasWrittenScore = (reg) => {
    if (!reg) return false;
    if (Array.isArray(reg.writtenExamSubjects) && reg.writtenExamSubjects.length > 0) return true;
    if (reg.writtenExamTotal !== undefined && reg.writtenExamTotal !== null && String(reg.writtenExamTotal).trim() !== '' && String(reg.writtenExamTotal).trim() !== '-') return true;
    if (reg.writtenExamScore !== undefined && reg.writtenExamScore !== null && String(reg.writtenExamScore).trim() !== '' && String(reg.writtenExamScore).trim() !== '-') return true;
    if (reg.examScore !== undefined && reg.examScore !== null && String(reg.examScore).trim() !== '' && String(reg.examScore).trim() !== '-') return true;
    return false;
  };

  const getWrittenScoreBadgeText = (reg) => {
    if (!reg) return '-';
    if (reg.writtenExamTotal !== undefined && reg.writtenExamTotal !== null && String(reg.writtenExamTotal).trim() !== '' && String(reg.writtenExamTotal).trim() !== '-') {
      return reg.writtenExamMaxTotal ? `${reg.writtenExamTotal}/${reg.writtenExamMaxTotal}` : `${reg.writtenExamTotal}`;
    }
    if (reg.writtenExamScore !== undefined && reg.writtenExamScore !== null && String(reg.writtenExamScore).trim() !== '' && String(reg.writtenExamScore).trim() !== '-') {
      return `${reg.writtenExamScore}`;
    }
    if (reg.examScore !== undefined && reg.examScore !== null && String(reg.examScore).trim() !== '' && String(reg.examScore).trim() !== '-') {
      return `${reg.examScore}`;
    }
    return '-';
  };

  // Collect all unique written exam subjects across activity & registrants
  const allWrittenSubjects = useMemo(() => {
    const map = new Map();
    // 1. From activity settings
    (activity?.writtenExamConfig?.subjects || activity?.writtenExamSubjects || []).forEach(sub => {
      if (sub?.name && String(sub.name).trim()) {
        const trimmed = String(sub.name).trim();
        map.set(trimmed, {
          id: sub.id || trimmed,
          name: trimmed,
          maxScore: Number(sub.maxScore) || 100
        });
      }
    });
    // 2. From all registrants' recorded subjects
    registrants.forEach(reg => {
      if (Array.isArray(reg.writtenExamSubjects)) {
        reg.writtenExamSubjects.forEach(sub => {
          if (sub?.name && String(sub.name).trim()) {
            const trimmed = String(sub.name).trim();
            if (!map.has(trimmed)) {
              map.set(trimmed, {
                id: sub.id || trimmed,
                name: trimmed,
                maxScore: Number(sub.maxScore) || 100
              });
            }
          }
        });
      }
    });
    return Array.from(map.values());
  }, [activity?.writtenExamConfig, activity?.writtenExamSubjects, registrants]);

  const visibleColumnsCount = 9
    + (hasWrittenExam ? 1 : 0) // คะแนนข้อเขียน
    + (isQueueType ? 2 : 0)
    + (isSeatType ? 1 : 0)
    + (activity?.enableScoring ? 1 : 0)
    + (hasStations ? 1 : 0)
    + (hasCertificate ? 1 : 0)
    + 1; // จัดการ

  const csvExportHeaders = [
    { label: "ลำดับ", key: "index" },
    { label: "ชื่อ-สกุล (ไทย)", key: "fullName" },
    { label: "NAME SURNAME (ENG)", key: "fullNameEn" },
    { label: "รหัสผู้สมัคร", key: "studentId" },
    { label: "เลขบัตรประชาชน", key: "nationalId" },
    { label: "ประเภท", key: "quota" },
    { label: "สถานะ", key: "status" },
    { label: "หลักสูตร", key: "course" },
    ...(hasWrittenExam ? [
      ...allWrittenSubjects.map(sub => ({
        label: `[ข้อเขียน] ${sub.name} (เต็ม ${sub.maxScore})`,
        key: `score_written_${sub.name}`
      })),
      { label: "รวมคะแนนสอบข้อเขียน", key: "writtenExamTotalScore" },
      ...(allWrittenSubjects.length > 0 ? [{ label: "คะแนนเต็มสอบข้อเขียน", key: "writtenExamMaxTotalScore" }] : []),
      { label: "สถานะสอบข้อเขียน", key: "writtenExamStatus" },
      { label: "ข้อเสนอแนะข้อเขียน", key: "writtenExamNotes" },
    ] : []),
    ...(hasStations ? [
      { label: "ผ่านฐาน (จำนวน)", key: "passedStationsCount" },
      { label: "กิจกรรมฐานทั้งหมด", key: "totalStationsCount" },
      { label: "สถานะผ่านทุกฐาน", key: "completedAllStations" }
    ] : []),
    ...(hasCertificate ? [
      { label: "สิทธิ์เกียรติบัตร", key: "certificateApproved" },
      { label: "ลิงก์เกียรติบัตร", key: "certificateUrl" }
    ] : []),
    ...(isSeatType ? [{ label: "เลขที่นั่ง", key: "seatNumber" }] : []),
    ...(isQueueType ? [
      { label: "ช่วงเวลา", key: "timeSlot" },
      { label: "คิว", key: "displayQueueNumber" }
    ] : []),
    ...(activity?.enableScoring && activity?.scoringConfig ? [
      ...(activity.scoringConfig.generalCriteria || []).map(g => {
        const gMax = g.maxScore !== undefined ? g.maxScore : g.weight;
        return {
          label: `[เกณฑ์ทั่วไป] ${g.name} (เต็ม ${gMax})`,
          key: `score_general_${g.id}`
        };
      }),
      { label: "รวมคะแนนเกณฑ์ทั่วไป", key: "generalTotalScore" },
      ...((activity.scoringConfig.quotaCriteriaList || []).flatMap((qGroup, qIdx) =>
        (qGroup.criteria || []).map(c => {
          const cMax = c.maxScore !== undefined ? c.maxScore : c.weight;
          return {
            label: `[ประเภท: ${qGroup.quotaName}] ${c.name} (เต็ม ${cMax})`,
            key: `score_quota_${qIdx}_${c.id}`
          };
        })
      )),
      { label: "รวมคะแนนเกณฑ์เฉพาะประเภท", key: "quotaTotalScore" },
      { label: "คะแนนรวมสัมภาษณ์ทั้งหมด", key: "finalTotalScore" },
      { label: "สถานะการประเมิน", key: "scoringStatus" },
      { label: "โต๊ะสัมภาษณ์", key: "interviewedChannelName" },
      { label: "กรรมการผู้ประเมิน", key: "examinerName" },
      { label: "ข้อเสนอแนะกรรมการ", key: "examinerNotes" },
      { label: "ลิงก์รูปถ่ายหลักฐาน (1)", key: "evidence_0" },
      { label: "ลิงก์รูปถ่ายหลักฐาน (2)", key: "evidence_1" },
      { label: "ลิงก์รูปถ่ายหลักฐาน (3)", key: "evidence_2" },
      { label: "ลิงก์รูปถ่ายหลักฐาน (4)", key: "evidence_3" },
      { label: "ลิงก์รูปถ่ายหลักฐาน (5)", key: "evidence_4" },
    ] : [])
  ];

  const csvExportData = registrants.map((reg, idx) => {
    const evalScore = reg.evaluationScore || {};
    const attached = reg.attachedDocuments || {};
    const allStations = activity?.stations || [];
    const passedStations = reg.passedStations || {};
    const passedCount = allStations.filter(s => passedStations[s.id]?.passed).length;
    const regQuota = reg.quota || evalScore.quota || '-';

    const writtenSubjects = Array.isArray(reg.writtenExamSubjects) ? reg.writtenExamSubjects : [];
    const writtenSubjectMap = new Map();
    writtenSubjects.forEach(s => {
      if (s?.name) writtenSubjectMap.set(String(s.name).trim(), s.score);
    });

    const isWrittenScored = hasWrittenScore(reg);
    const writtenTotalVal = reg.writtenExamTotal !== undefined && reg.writtenExamTotal !== null
      ? `${reg.writtenExamTotal}`
      : (reg.writtenExamScore !== undefined && reg.writtenExamScore !== null && String(reg.writtenExamScore).trim() !== ''
        ? `${reg.writtenExamScore}`
        : (reg.examScore !== undefined && reg.examScore !== null && String(reg.examScore).trim() !== '' ? `${reg.examScore}` : '-'));

    const writtenMaxVal = reg.writtenExamMaxTotal !== undefined && reg.writtenExamMaxTotal !== null
      ? `${reg.writtenExamMaxTotal}`
      : '-';

    const row = {
      index: idx + 1,
      fullName: reg.fullName || '',
      fullNameEn: reg.fullNameEn || '',
      studentId: reg.studentId || '',
      nationalId: reg.nationalId || '',
      quota: regQuota,
      status: translateStatus(reg.status),
      course: reg.course || '',
      writtenExamScore: writtenTotalVal,
      writtenExamTotalScore: writtenTotalVal,
      writtenExamMaxTotalScore: writtenMaxVal,
      writtenExamStatus: isWrittenScored ? 'ประเมินแล้ว' : 'รอประเมิน',
      writtenExamNotes: reg.writtenExamNotes || '-',
      ...(hasStations ? {
        passedStationsCount: passedCount,
        totalStationsCount: allStations.length,
        completedAllStations: (allStations.length > 0 && passedCount === allStations.length)
          ? 'ผ่านครบทุกฐาน'
          : (passedCount > 0 ? `ผ่าน ${passedCount}/${allStations.length}` : 'ยังไม่ผ่าน')
      } : {}),
      ...(hasCertificate ? {
        certificateApproved: reg.certificateApproved ? 'อนุมัติ' : 'ยังไม่อนุมัติ',
        certificateUrl: reg.certificateUrl || ''
      } : {}),
      seatNumber: reg.seatNumber || '',
      timeSlot: reg.timeSlot || '',
      displayQueueNumber: reg.displayQueueNumber || '',
      generalTotalScore: evalScore.isScored
        ? (evalScore.generalTotal !== undefined ? `${evalScore.generalTotal}` : (evalScore.calculatedGeneralTotal !== undefined ? `${evalScore.calculatedGeneralTotal}` : '-'))
        : '-',
      quotaTotalScore: evalScore.isScored
        ? (evalScore.quotaTotal !== undefined ? `${evalScore.quotaTotal}` : (evalScore.calculatedQuotaTotal !== undefined ? `${evalScore.calculatedQuotaTotal}` : '-'))
        : '-',
      finalTotalScore: evalScore.isScored ? `${evalScore.finalTotalScore}` : '-',
      scoringStatus: evalScore.isScored ? 'ประเมินแล้ว' : 'รอประเมิน',
      interviewedChannelName: reg.interviewedChannelName || evalScore.channelName || reg.currentChannelName || '-',
      examinerName: (() => {
        const rawEx = evalScore.examinerName || reg.interviewedBy || '';
        if (rawEx && rawEx !== 'กรรมการประจำช่องบริการ') {
          return rawEx;
        }
        const chId = reg.interviewedChannelId || evalScore.channelId || reg.currentChannelId;
        const chName = reg.interviewedChannelName || evalScore.channelName || reg.currentChannelName;
        const matchedCh = activityChannels.find(c =>
          (chId && String(c.id) === String(chId)) ||
          (chName && (c.channelName === chName || c.name === chName))
        );
        const chExaminers = [matchedCh?.examiner1, matchedCh?.examiner2].filter(Boolean).join(', ');
        return chExaminers || (rawEx && rawEx !== 'กรรมการประจำช่องบริการ' ? rawEx : '-');
      })(),
      examinerNotes: evalScore.notes || '-'
    };

    allWrittenSubjects.forEach(sub => {
      const rawVal = writtenSubjectMap.get(sub.name);
      row[`score_written_${sub.name}`] = rawVal !== undefined && rawVal !== '' ? rawVal : '-';
    });

    if (activity?.enableScoring && activity?.scoringConfig) {
      // General criteria scores
      (activity.scoringConfig.generalCriteria || []).forEach(g => {
        const raw = evalScore.generalScores?.[g.id];
        row[`score_general_${g.id}`] = raw !== undefined ? raw : '-';
      });

      // Type (Quota) criteria scores across all groups
      (activity.scoringConfig.quotaCriteriaList || []).forEach((qGroup, qIdx) => {
        const isMatchingGroup = regQuota === qGroup.quotaName;
        (qGroup.criteria || []).forEach(c => {
          const raw = evalScore.quotaScores?.[c.id];
          row[`score_quota_${qIdx}_${c.id}`] = (isMatchingGroup && raw !== undefined) ? raw : (raw !== undefined ? raw : '-');
        });
      });

      // Evidence Photo URLs
      const photoUrls = [];
      if (Array.isArray(attached.evidence)) {
        photoUrls.push(...attached.evidence);
      } else if (Array.isArray(attached)) {
        photoUrls.push(...attached);
      } else if (typeof attached === 'object') {
        Object.values(attached).forEach(val => {
          if (Array.isArray(val)) photoUrls.push(...val);
          else if (typeof val === 'string' && val) photoUrls.push(val);
        });
      }
      for (let i = 0; i < 5; i++) {
        row[`evidence_${i}`] = photoUrls[i] || '';
      }
    }

    return row;
  });

  const stats = {
    total: registrants.length,
    byStatus: registrants.reduce((acc, curr) => {
      const status = curr.status || 'registered';
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {}),
    byCourse: registrants.reduce((acc, curr) => {
      const course = curr.course || 'ไม่ระบุ';
      acc[course] = (acc[course] || 0) + 1;
      return acc;
    }, {}),
    byTimeSlot: registrants.reduce((acc, curr) => {
      if (activity?.type === 'queue') {
        const slot = curr.timeSlot || 'ไม่ระบุ';
        acc[slot] = (acc[slot] || 0) + 1;
      }
      return acc;
    }, {}),
    byZone: registrants.reduce((acc, curr) => {
      if (activity?.type !== 'queue' && curr.seatNumber) {
        const cfg = activity?.examConfig;
        if (cfg && Array.isArray(cfg.zones) && cfg.zones.length > 0 && typeof cfg.zones[0] === 'object') {
          const num = parseInt(curr.seatNumber.replace(/^[A-Za-z0-9]+-/, ''), 10);
          let foundZone = null;
          for (const z of cfg.zones) {
            if (curr.seatNumber.startsWith(`${z.name}-`) || curr.seatNumber.startsWith(z.name)) {
              foundZone = `โซน ${z.name}`;
              break;
            }
            if (!isNaN(num) && num >= z.startNumber && num <= (z.endNumber || (z.startNumber + (cfg.rows * cfg.cols) - 1))) {
              foundZone = `โซน ${z.name}`;
              break;
            }
          }
          const zoneKey = foundZone || 'Other';
          acc[zoneKey] = (acc[zoneKey] || 0) + 1;
        } else {
          const match = curr.seatNumber.match(/^([A-Za-z]+)/);
          const zone = match ? `โซน ${match[1]}` : 'Other';
          acc[zone] = (acc[zone] || 0) + 1;
        }
      }
      return acc;
    }, {})
  };

  const handleUpdateCounter = async () => {
    if (!editingCounter || !activity) return;
    try {
      const activityRef = doc(db, 'activities', activityId);
      const currentCounters = activity.queueCounters || {};
      const newCounters = {
        ...currentCounters,
        [editingCounter.courseName]: parseInt(editingCounter.value, 10) || 0
      };
      await updateDoc(activityRef, { queueCounters: newCounters });
      setActivity(prev => ({ ...prev, queueCounters: newCounters }));
      setMessage('✅ บันทึก Counter คิวแล้ว');
      setEditingCounter(null);
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setMessage(`❌ เกิดข้อผิดพลาด: ${error.message}`);
    }
  };

  const handleResetAllCounters = async () => {
    const coursesInActivity = [...new Set(registrants.map(r => r.course).filter(Boolean))];
    if (coursesInActivity.length === 0) {
      setMessage('❌ ไม่มีหลักสูตรที่จะรีเซ็ต');
      return;
    }

    const summaryLines = [];
    const resetCounters = {};

    coursesInActivity.forEach(courseName => {
      const queueNumbers = registrants
        .filter(r => r.course === courseName && (r.displayQueueNumber || r.queueNumber))
        .map(r => {
          if (r.displayQueueNumber) {
            const str = String(r.displayQueueNumber).trim();
            const afterDash = str.includes('-') ? str.split('-').pop().trim() : str;
            const match = afterDash.match(/(\d+)\s*$/);
            if (match) return parseInt(match[1], 10) || 0;
          }
          return Number(r.queueNumber) || 0;
        })
        .filter(n => n > 0)
        .sort((a, b) => a - b);

      const maxNum = queueNumbers.length > 0 ? queueNumbers[queueNumbers.length - 1] : 0;
      const nextNumber = maxNum + 1;

      resetCounters[courseName] = maxNum;
      const courseInfo = courseOptions.find(c => c.name === courseName);
      const prefix = (courseInfo?.shortName || '').trim() || 'Q';
      summaryLines.push(`${courseName}: ${prefix}-${String(nextNumber).padStart(3, '0')}`);
    });

    const confirmed = await showConfirm({
      title: 'รีเซ็ต Counter คิว',
      message: `รีเซ็ต Counter เพื่อหาเลขที่หายไป:\n\nคิวถัดไป:\n${summaryLines.join('\n')}\n\nต้องการดำเนินการต่อหรือไม่?`,
      type: 'warning',
      confirmText: 'รีเซ็ต Counter',
      cancelText: 'ยกเลิก'
    });

    if (!confirmed) return;

    try {
      const activityRef = doc(db, 'activities', activityId);
      await updateDoc(activityRef, { queueCounters: resetCounters });
      setActivity(prev => ({ ...prev, queueCounters: resetCounters }));
      showToast({ message: 'รีเซ็ต Counter เรียบร้อยแล้ว', type: 'success' });
    } catch (error) {
      showAlert({
        title: 'เกิดข้อผิดพลาด',
        message: `ไม่สามารถรีเซ็ตได้: ${error.message}`,
        type: 'error'
      });
    }
  };


  if (isLoading) {
    return (
      <div className="p-12 text-center text-slate-400 text-xs">
        <div className="w-6 h-6 border-2 border-slate-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
        กำลังโหลดข้อมูลนักเรียนและที่นั่ง...
      </div>
    );
  }

  const SortIcon = ({ columnKey }) => {
    if (sortConfig.key !== columnKey) return <span className="text-slate-300 ml-1">⇅</span>;
    return sortConfig.direction === 'asc' ? <span className="text-[#0b0084] ml-1">↑</span> : <span className="text-[#0b0084] ml-1">↓</span>;
  };

  return (
    <div className="p-4 md:p-6 space-y-3">
      {/* Top Header */}
      <div className="bg-white p-3 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link
            href="/admin/activity"
            className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            title="กลับหน้ารายการกิจกรรม"
          >
            ←
          </Link>
          <div>
            <h1 className="text-sm font-semibold text-slate-900">
              {activity?.type === 'queue' ? 'จัดการข้อมูลนักเรียน & คิว' : activity?.type === 'event' ? 'จัดการข้อมูลผู้ลงทะเบียน' : 'จัดการข้อมูลนักเรียน & ที่นั่ง'}
            </h1>
            <p className="text-xs text-slate-500">{activity?.name} (ประเภท: {activity?.type})</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(activity?.type === 'exam' || activity?.type === 'graduation') && (
            <Link
              href={`/admin/activity/seats/${activityId}/chart`}
              className="px-4 py-2 bg-[#166E7C] hover:bg-[#0F5661] text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 flex items-center gap-1.5"
            >
              <span>🗺️ ผังที่นั่ง</span>
            </Link>
          )}
        </div>
      </div>

      {message && (
        <div className={`p-2.5 rounded text-xs border ${message.includes('❌') || message.includes('ข้อผิดพลาด') ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
          {message}
        </div>
      )}

      {/* Control Tools Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Import/Export Card */}
        <div className="bg-white p-3.5 rounded-lg border border-slate-200 flex flex-col justify-between space-y-3">
          <div className="space-y-2">
            <h2 className="text-xs font-semibold text-slate-900 uppercase">นำเข้า / ส่งออกข้อมูล</h2>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">นำเข้าไฟล์ CSV</label>
              <input
                type="file"
                accept=".csv"
                onChange={handleFileUpload}
                className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-200 file:text-xs file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100 cursor-pointer border border-slate-200 rounded p-1 bg-white"
              />
              <span className="text-[10px] text-slate-400 block mt-1">
                Header: fullName (ไทย), fullNameEn (อังกฤษ), studentId, nationalId, course, ประเภท (quota), คะแนนสอบข้อเขียน (writtenExamScore){isSeatType ? ', seatNumber' : ''}{isQueueType ? ', timeSlot, displayQueueNumber' : ''}{hasCertificate ? ', certificateApproved (สิทธิ์เกียรติบัตร), certificateUrl' : ''}, status
              </span>
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="flex gap-2 items-center">
              <CSVLink
                data={csvExportData}
                headers={csvExportHeaders}
                filename={`registrants_${activityId}.csv`}
                className="flex-1 py-1.5 px-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg text-center block transition-colors truncate"
              >
                Export CSV ทั้งหมด ({registrants.length})
              </CSVLink>

              <button
                type="button"
                onClick={handleSyncEnglishNamesFromProfiles}
                disabled={isLoading || isSyncingProfiles}
                className="py-1.5 px-2.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-medium rounded-lg text-center flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                title="ดึงชื่อ-นามสกุลภาษาอังกฤษจาก studentProfiles ที่นักเรียนบันทึกไว้ใน LINE มาใส่ในกิจกรรมนี้"
              >
                <span>{isSyncingProfiles ? 'กำลังดึงข้อมูล...' : 'ดึงชื่อ ENG จากโปรไฟล์'}</span>
                {!isSyncingProfiles && registrants.filter(r => !r.fullNameEn).length > 0 && (
                  <span className="bg-indigo-200/90 text-indigo-800 text-[10px] px-1.5 py-0.2 rounded-full font-semibold">
                    {registrants.filter(r => !r.fullNameEn).length}
                  </span>
                )}
              </button>
            </div>

            {(activity?.type === 'exam' || activity?.type === 'graduation') && (
              <div className="flex gap-2">
                <button
                  onClick={() => setSortConfig({ key: 'fullName', direction: 'asc' })}
                  className="flex-1 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg transition-colors cursor-pointer"
                >
                  เรียง ก-ฮ
                </button>
                <button
                  onClick={handleAutoAssign}
                  disabled={isLoading}
                  className="flex-1 py-2 bg-[#166E7C] hover:bg-[#0F5661] text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  จัดที่นั่ง Auto
                </button>
              </div>
            )}
          </div>

        </div>

        {/* Add Participant Card */}
        <div className="bg-white p-3.5 rounded-lg border border-slate-200 space-y-2">
          <h2 className="text-xs font-semibold text-slate-900 uppercase">เพิ่มนักเรียนรายบุคคล</h2>
          <form onSubmit={handleAddParticipant} className="space-y-2">
            <div>
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[10px] text-slate-600 font-semibold">NAME SURNAME (ENG)</span>
                <span className="text-[9px] text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">ตัวพิมพ์ใหญ่ / No title</span>
              </div>
              <input
                type="text"
                value={form.fullNameEn}
                onChange={e => setForm({ ...form, fullNameEn: e.target.value.toUpperCase() })}
                placeholder="FIRSTNAME LASTNAME"
                className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400 font-medium uppercase"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <input
                  type="text"
                  value={form.fullName}
                  onChange={e => setForm({ ...form, fullName: e.target.value })}
                  placeholder="ชื่อ-นามสกุล (ไทย) *"
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400"
                  required
                />
              </div>
              <div>
                <input
                  type="text"
                  value={form.studentId}
                  onChange={e => setForm({ ...form, studentId: e.target.value })}
                  placeholder="รหัสผู้สมัคร"
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <input
                  type="tel"
                  value={form.nationalId}
                  onChange={e => setForm({ ...form, nationalId: e.target.value.replace(/\D/g, '').slice(0, 13) })}
                  placeholder="เลขบัตร ปชช. (13 หลัก) *"
                  maxLength={13}
                  pattern="\d{13}"
                  title="กรุณากรอกเลขบัตรประชาชน 13 หลัก"
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400 font-mono"
                  required
                />
              </div>
              <div>
                <select
                  value={form.course}
                  onChange={e => setForm({ ...form, course: e.target.value })}
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 outline-none"
                >
                  <option value="">เลือกหลักสูตร</option>
                  {courseOptions.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                {quotaOptions.length > 0 ? (
                  <select
                    value={form.quota}
                    onChange={e => setForm({ ...form, quota: e.target.value })}
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 outline-none"
                  >
                    <option value="">เลือกประเภท (เว้นว่างได้)</option>
                    {quotaOptions.map((q, idx) => (
                      <option key={idx} value={q.quotaName}>{q.quotaName}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={form.quota}
                    onChange={e => setForm({ ...form, quota: e.target.value })}
                    placeholder="ประเภท (เว้นว่างได้)"
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none"
                  />
                )}
              </div>
              <div>
                <input
                  type="text"
                  value={form.writtenExamScore}
                  onChange={e => setForm({ ...form, writtenExamScore: e.target.value })}
                  placeholder="คะแนนสอบข้อเขียน (ถ้ามี)"
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400"
                />
              </div>
            </div>

            {activity?.type === 'queue' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <select
                    value={form.timeSlot}
                    onChange={e => setForm({ ...form, timeSlot: e.target.value })}
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 outline-none"
                    required
                  >
                    <option value="">เลือกช่วงเวลา *</option>
                    {timeSlotOptions.map(t => <option key={t.id} value={t.name}>{t.name}</option>)}
                  </select>
                </div>
                <div>
                  <input
                    type="text"
                    value={form.displayQueueNumber}
                    onChange={e => setForm({ ...form, displayQueueNumber: e.target.value })}
                    placeholder="เลขคิว (เว้นว่างได้)"
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none"
                  />
                </div>
              </div>
            )}

            {hasCertificate && (
              <div>
                <input
                  type="url"
                  value={form.certificateUrl}
                  onChange={e => setForm({ ...form, certificateUrl: e.target.value })}
                  placeholder="ลิงก์เกียรติบัตรรายบุคคล (เว้นว่างได้)"
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-800 outline-none focus:border-slate-400"
                />
              </div>
            )}

            <button
              type="submit"
              className="w-full py-2.5 bg-[#166E7C] hover:bg-[#0F5661] text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              + เพิ่มรายชื่อ
            </button>

          </form>
        </div>

        {/* Queue Counter Card (If Queue Type) */}
        {activity?.type === 'queue' ? (
          <div className="bg-white p-3.5 rounded-lg border border-slate-200 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 uppercase">จัดการ Counter คิว</h2>
              <button
                onClick={handleResetAllCounters}
                className="text-[11px] text-red-600 hover:underline"
              >
                รีเซ็ตทั้งหมด
              </button>
            </div>

            <div className="space-y-1.5 max-h-[140px] overflow-y-auto pr-1">
              {courseOptions.filter(course => registrants.some(r => r.course === course.name)).map(course => {
                const currentCounter = activity?.queueCounters?.[course.name] || 0;
                const nextQueue = currentCounter + 1;
                const isEditing = editingCounter?.courseName === course.name;

                return (
                  <div key={course.id} className="p-1.5 bg-slate-50 border border-slate-200 rounded text-xs flex items-center justify-between gap-2">
                    <span className="truncate flex-1 font-medium text-slate-800">{course.name}</span>
                    {isEditing ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={editingCounter.value}
                          onChange={(e) => setEditingCounter({ ...editingCounter, value: e.target.value })}
                          className="w-12 px-1 py-0.5 border border-slate-300 rounded text-xs bg-white"
                          min="0"
                        />
                        <button onClick={handleUpdateCounter} className="px-1.5 py-0.5 bg-emerald-600 text-white rounded text-[10px]">✓</button>
                        <button onClick={() => setEditingCounter(null)} className="px-1.5 py-0.5 bg-slate-200 text-slate-600 rounded text-[10px]">✕</button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-slate-500">Counter: <strong className="text-slate-800">{currentCounter}</strong></span>
                        <span className="text-blue-600 font-medium">Next: {course.shortName}-{String(nextQueue).padStart(3, '0')}</span>
                        <button
                          onClick={() => setEditingCounter({ courseName: course.name, value: currentCounter })}
                          className="text-slate-400 hover:text-slate-700"
                        >
                          ✎
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : isGeneralEvent ? (
          /* Summary Snapshot Card for General Event (No seats) */
          <div className="bg-white p-3.5 rounded-lg border border-slate-200 flex flex-col justify-between space-y-2">
            <h2 className="text-xs font-semibold text-slate-900 uppercase">สรุปภาพรวมผู้สมัคร</h2>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                <span className="text-slate-500 block text-[11px]">ทั้งหมด</span>
                <span className="text-sm font-semibold text-slate-900">{stats.total} คน</span>
              </div>
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded">
                <span className="text-emerald-700 block text-[11px]">เช็คอินแล้ว</span>
                <span className="text-sm font-semibold text-emerald-800">{stats.byStatus['checked-in'] || 0} คน</span>
              </div>
              <div className="p-2 bg-blue-50 border border-blue-200 rounded">
                <span className="text-blue-700 block text-[11px]">ลงทะเบียนแล้ว</span>
                <span className="text-sm font-semibold text-blue-800">{stats.byStatus['registered'] || 0} คน</span>
              </div>
            </div>
          </div>
        ) : (
          /* Summary Snapshot Card for Exam / Grad */
          <div className="bg-white p-3.5 rounded-lg border border-slate-200 flex flex-col justify-between space-y-2">
            <h2 className="text-xs font-semibold text-slate-900 uppercase">สรุปภาพรวมผู้สมัคร</h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                <span className="text-slate-500 block text-[11px]">ทั้งหมด</span>
                <span className="text-sm font-semibold text-slate-900">{stats.total} คน</span>
              </div>
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded">
                <span className="text-emerald-700 block text-[11px]">เช็คอินแล้ว</span>
                <span className="text-sm font-semibold text-emerald-800">{stats.byStatus['checked-in'] || 0} คน</span>
              </div>
              <div className="p-2 bg-blue-50 border border-blue-200 rounded">
                <span className="text-blue-700 block text-[11px]">ลงทะเบียนแล้ว</span>
                <span className="text-sm font-semibold text-blue-800">{stats.byStatus['registered'] || 0} คน</span>
              </div>
              <div className="p-2 bg-purple-50 border border-purple-200 rounded">
                <span className="text-purple-700 block text-[11px]">จัดที่นั่งแล้ว</span>
                <span className="text-sm font-semibold text-purple-800">{registrants.filter(r => r.seatNumber).length} คน</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Registrants Table Container */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        {/* Table Toolbar */}
        <div className="p-3 border-b border-slate-200 flex flex-col sm:flex-row justify-between items-center gap-2 bg-slate-50">
          <span className="text-xs font-semibold text-slate-800">
            รายชื่อผู้ลงทะเบียน ({registrants.length} คน)
          </span>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Selected items action banner */}
            {selectedIds.length > 0 && (
              <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded flex-wrap">
                <span className="text-xs font-semibold text-rose-800">
                  เลือกอยู่ {selectedIds.length} รายการ:
                </span>
                {hasCertificate && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleBatchToggleCertificate(true)}
                      disabled={isLoading}
                      className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded transition-colors shadow-xs flex items-center gap-1 cursor-pointer"
                      title="อนุมัติเกียรติบัตรให้นักเรียนที่เลือกทั้งหมด"
                    >
                      <span>✓</span>
                      <span>อนุมัติ ({selectedIds.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBatchToggleCertificate(false)}
                      disabled={isLoading}
                      className="px-2 py-0.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-medium rounded transition-colors cursor-pointer"
                      title="ปิดสิทธิ์เกียรติบัตรของนักเรียนที่เลือก"
                    >
                      ปิดสิทธิ์ ({selectedIds.length})
                    </button>
                  </>
                )}
                <button
                  onClick={handleDeleteSelected}
                  disabled={isLoading}
                  className="px-2.5 py-0.5 bg-red-600 hover:bg-red-700 text-white text-xs font-medium rounded transition-colors shadow-xs cursor-pointer"
                >
                  ลบที่เลือก ({selectedIds.length})
                </button>
                <button
                  onClick={() => setSelectedIds([])}
                  className="px-2 py-0.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs rounded transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
              </div>
            )}

            <button
              onClick={() => setShowSummary(true)}
              className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs rounded transition-colors"
            >
              📊 สรุปยอด
            </button>

            {isEditMode ? (
              <>
                <button
                  onClick={handleUpdateAll}
                  disabled={isLoading}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded transition-colors disabled:opacity-50"
                >
                  {isLoading ? 'กำลังบันทึก...' : 'บันทึกทั้งหมด'}
                </button>
                <button
                  onClick={handleCancelAll}
                  className="px-3 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs rounded transition-colors"
                >
                  ยกเลิก
                </button>
              </>
            ) : (
              <button
                onClick={() => setIsEditMode(true)}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs rounded transition-colors"
              >
                ✎ แก้ไขตาราง
              </button>
            )}

            <button
              onClick={handleDeleteAll}
              disabled={isLoading}
              className="px-2.5 py-1 bg-white hover:bg-red-50 border border-red-200 text-red-600 text-xs rounded transition-colors"
            >
              ลบทั้งหมด
            </button>
          </div>
        </div>

        {/* Table View */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
              <tr>
                <th className="px-3 py-2.5 w-10 text-center border-r border-slate-200">
                  <input
                    type="checkbox"
                    checked={sortedRegistrants.length > 0 && selectedIds.length === sortedRegistrants.length}
                    onChange={handleToggleSelectAll}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer accent-indigo-600"
                    title="เลือกทั้งหมด"
                  />
                </th>
                <th className="px-3 py-2.5 w-10 text-center border-r border-slate-200">#</th>
                <th className="px-3 py-2.5 min-w-[160px] border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('fullName')}>
                  <div className="flex items-center justify-between">ชื่อ-สกุล (ไทย) <SortIcon columnKey="fullName" /></div>
                </th>
                <th className="px-3 py-2.5 min-w-[160px] border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('fullNameEn')}>
                  <div className="flex items-center justify-between">NAME SURNAME (ENG) <SortIcon columnKey="fullNameEn" /></div>
                </th>
                <th className="px-3 py-2.5 w-28 border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('studentId')}>
                  <div className="flex items-center justify-between">รหัสผู้สมัคร <SortIcon columnKey="studentId" /></div>
                </th>
                <th className="px-3 py-2.5 w-32 border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('nationalId')}>
                  <div className="flex items-center justify-between">เลขบัตร ปชช. <SortIcon columnKey="nationalId" /></div>
                </th>
                <th className="px-3 py-2.5 w-28 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('status')}>
                  <div className="flex items-center justify-between">สถานะ <SortIcon columnKey="status" /></div>
                </th>
                <th className="px-3 py-2.5 min-w-[140px] border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('course')}>
                  <div className="flex items-center justify-between">หลักสูตร <SortIcon columnKey="course" /></div>
                </th>
                <th className="px-3 py-2.5 min-w-[130px] border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('quota')}>
                  <div className="flex items-center justify-between">ประเภท <SortIcon columnKey="quota" /></div>
                </th>

                {hasWrittenExam && (
                  <th className="px-3 py-2.5 w-28 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('writtenExamScore')}>
                    <div className="flex items-center justify-between">คะแนนข้อเขียน <SortIcon columnKey="writtenExamScore" /></div>
                  </th>
                )}

                {isQueueType && (
                  <>
                    <th className="px-3 py-2.5 w-28 border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('timeSlot')}>
                      <div className="flex items-center justify-between">ช่วงเวลา <SortIcon columnKey="timeSlot" /></div>
                    </th>
                    <th className="px-3 py-2.5 w-24 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('displayQueueNumber')}>
                      <div className="flex items-center justify-between">คิว <SortIcon columnKey="displayQueueNumber" /></div>
                    </th>
                  </>
                )}

                {isSeatType && (
                  <th className="px-3 py-2.5 w-24 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('seatNumber')}>
                    <div className="flex items-center justify-between">ที่นั่ง <SortIcon columnKey="seatNumber" /></div>
                  </th>
                )}

                {activity?.enableScoring && (
                  <th className="px-3 py-2.5 w-32 text-center border-r border-slate-200 whitespace-nowrap">
                    คะแนนรวม
                  </th>
                )}

                {hasStations && (
                  <th className="px-2.5 py-2.5 w-32 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('passedStations')}>
                    <div className="flex items-center justify-between">
                      <span>กิจกรรมฐาน</span>
                      <SortIcon columnKey="passedStations" />
                    </div>
                  </th>
                )}

                {hasCertificate && (
                  <th className="px-2.5 py-2.5 w-28 text-center border-r border-slate-200 cursor-pointer hover:text-slate-900" onClick={() => handleSort('certificateApproved')}>
                    <div className="flex items-center justify-between">
                      <span>เกียรติบัตร</span>
                      <SortIcon columnKey="certificateApproved" />
                    </div>
                  </th>
                )}

                <th className="px-3 py-2.5 w-16 text-center">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {sortedRegistrants.map((reg, index) => {
                const isEditing = isEditMode;
                const isSelected = selectedIds.includes(reg.id);
                return (
                  <tr
                    key={reg.id}
                    className={`transition-colors ${
                      isEditing
                        ? 'bg-amber-50/50'
                        : isSelected
                        ? 'bg-indigo-50/40 hover:bg-indigo-50/60'
                        : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="px-3 py-2 text-center border-r border-slate-100 bg-slate-50/20">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(reg.id)}
                        className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer accent-indigo-600"
                      />
                    </td>
                    <td className="px-3 py-2 text-center text-slate-400 border-r border-slate-100 bg-slate-50/40">{index + 1}</td>
                    <td className="px-3 py-2 font-medium text-slate-900 border-r border-slate-100">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editStates[reg.id]?.fullName || ''}
                          onChange={(e) => handleInputChange(reg.id, 'fullName', e.target.value)}
                          className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs"
                        />
                      ) : (
                        reg.fullName
                      )}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-800 border-r border-slate-100 uppercase">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editStates[reg.id]?.fullNameEn || ''}
                          onChange={(e) => handleInputChange(reg.id, 'fullNameEn', e.target.value.toUpperCase())}
                          placeholder="NAME SURNAME"
                          className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs uppercase"
                        />
                      ) : (
                        reg.fullNameEn || '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editStates[reg.id]?.studentId || ''}
                          onChange={(e) => handleInputChange(reg.id, 'studentId', e.target.value)}
                          className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs"
                        />
                      ) : (
                        reg.studentId || '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                      {isEditing ? (
                        <input
                          type="tel"
                          value={editStates[reg.id]?.nationalId || ''}
                          onChange={(e) => handleInputChange(reg.id, 'nationalId', e.target.value)}
                          maxLength={13}
                          className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs font-mono"
                        />
                      ) : (
                        reg.nationalId
                      )}
                    </td>
                    <td className="px-3 py-2 text-center border-r border-slate-100">
                      {isEditing ? (
                        <select
                          value={editStates[reg.id]?.status || 'registered'}
                          onChange={(e) => handleInputChange(reg.id, 'status', e.target.value)}
                          className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs"
                        >
                          <option value="registered">ลงทะเบียนแล้ว</option>
                          <option value="checked-in">เช็คอินแล้ว</option>
                          <option value="calling">กำลังเรียก</option>
                          <option value="called">เรียกคิวแล้ว</option>
                          <option value="waitlisted">รอคิว</option>
                          <option value="interviewing">สอบสัมภาษณ์</option>
                          <option value="completed">จบกิจกรรมแล้ว (เช็คเอาต์)</option>
                          <option value="cancelled">ยกเลิกแล้ว</option>
                        </select>
                      ) : (
                        <StatusBadge 
                          status={reg.status} 
                          checkedOut={reg.checkedOut || reg.checkedOutAt}
                          hasEvaluated={reg.hasEvaluated || reg.evaluated || reg.evaluationScore?.isScored}
                        />
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                      {isEditing ? (
                        <select
                          value={editStates[reg.id]?.course || ''}
                          onChange={(e) => handleInputChange(reg.id, 'course', e.target.value)}
                          className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs"
                        >
                          <option value="">เลือกหลักสูตร</option>
                          {courseOptions.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                        </select>
                      ) : (
                        reg.course || '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                      {isEditing ? (
                        quotaOptions.length > 0 ? (
                          <select
                            value={editStates[reg.id]?.quota || ''}
                            onChange={(e) => handleInputChange(reg.id, 'quota', e.target.value)}
                            className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs"
                          >
                            <option value="">- เลือกประเภท -</option>
                            {quotaOptions.map((q, qIdx) => (
                              <option key={qIdx} value={q.quotaName}>{q.quotaName}</option>
                            ))}
                            {editStates[reg.id]?.quota && !quotaOptions.some(q => q.quotaName === editStates[reg.id]?.quota) && (
                              <option value={editStates[reg.id].quota}>{editStates[reg.id].quota}</option>
                            )}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={editStates[reg.id]?.quota || ''}
                            onChange={(e) => handleInputChange(reg.id, 'quota', e.target.value)}
                            placeholder="ระบุประเภท"
                            className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs"
                          />
                        )
                      ) : (
                        (reg.quota || reg.evaluationScore?.quota) ? (
                          <span className="inline-block px-2 py-0.5 rounded text-xs bg-slate-100 text-slate-700 font-medium border border-slate-200">
                            {reg.quota || reg.evaluationScore?.quota}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )
                      )}
                    </td>

                    {hasWrittenExam && (
                      <td className="px-3 py-2 text-center border-r border-slate-100 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStates[reg.id]?.writtenExamScore || ''}
                            onChange={(e) => handleInputChange(reg.id, 'writtenExamScore', e.target.value)}
                            placeholder="คะแนน"
                            className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs text-center font-semibold"
                          />
                        ) : (
                          <div className="flex items-center justify-center gap-1.5">
                            {hasWrittenScore(reg) ? (
                              <button
                                type="button"
                                onClick={() => setWrittenExamModalReg(reg)}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 transition-all cursor-pointer shadow-xs active:scale-95"
                                title="คลิกเพื่อดูหรือแก้ไขคะแนนสอบข้อเขียนรายวิชา"
                              >
                                <span>{getWrittenScoreBadgeText(reg)}</span>
                                <span className="text-[11px]">📝</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setWrittenExamModalReg(reg)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-500 hover:text-amber-800 bg-slate-50 hover:bg-amber-50 border border-slate-200 hover:border-amber-300 transition-all cursor-pointer shadow-xs active:scale-95"
                                title="คลิกเพื่อบันทึกคะแนนสอบข้อเขียนรายวิชา"
                              >
                                <span>รอประเมิน</span>
                                <span className="text-[11px]">📝</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    )}

                    {isQueueType && (
                      <>
                        <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                          {isEditing ? (
                            <select
                              value={editStates[reg.id]?.timeSlot || ''}
                              onChange={(e) => handleInputChange(reg.id, 'timeSlot', e.target.value)}
                              className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs"
                            >
                              <option value="">เลือกช่วงเวลา</option>
                              {timeSlotOptions.map(t => <option key={t.id} value={t.name}>{t.name}</option>)}
                            </select>
                          ) : (
                            reg.timeSlot || '-'
                          )}
                        </td>
                        <td className="px-3 py-2 text-center text-[#0b0084] font-medium border-r border-slate-100">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editStates[reg.id]?.displayQueueNumber || ''}
                              onChange={(e) => handleInputChange(reg.id, 'displayQueueNumber', e.target.value)}
                              className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs text-center"
                            />
                          ) : (
                            reg.displayQueueNumber || '-'
                          )}
                        </td>
                      </>
                    )}

                    {isSeatType && (
                      <td className="px-3 py-2 text-center text-[#0b0084] font-medium border-r border-slate-100">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStates[reg.id]?.seatNumber || ''}
                            onChange={(e) => handleInputChange(reg.id, 'seatNumber', e.target.value)}
                            className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded text-xs text-center uppercase"
                          />
                        ) : (
                          reg.seatNumber || '-'
                        )}
                      </td>
                    )}

                    {activity?.enableScoring && (
                      <td className="px-3 py-2 text-center border-r border-slate-100 whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          {reg.evaluationScore?.isScored ? (
                            <button
                              type="button"
                              onClick={() => setScoringRegistrant(reg)}
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-all cursor-pointer"
                              title="คลิกเพื่อแก้ไขคะแนนและรูปถ่ายหลักฐาน"
                            >
                              <span>{reg.evaluationScore.finalTotalScore}</span>
                              <span className="text-[11px]">📝</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setScoringRegistrant(reg)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-500 hover:text-indigo-700 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 transition-all cursor-pointer"
                              title="คลิกเพื่อบันทึกคะแนนและรูปถ่ายหลักฐาน"
                            >
                              <span>รอประเมิน</span>
                              <span className="text-[11px]">📝</span>
                            </button>
                          )}
                        </div>
                      </td>
                    )}

                    {hasStations && (
                      <td className="px-2.5 py-2 text-center border-r border-slate-100 whitespace-nowrap">
                        {(() => {
                          const allStations = activity?.stations || [];
                          const totalCount = allStations.length;
                          const passedStations = reg.passedStations || {};
                          const passedCount = allStations.filter(s => passedStations[s.id]?.passed).length;
                          const isComplete = totalCount > 0 && passedCount === totalCount;

                          return (
                            <div className="inline-flex items-center justify-center gap-1.5">
                              {allStations.map((st, idx) => {
                                const isPassed = Boolean(passedStations[st.id]?.passed);
                                const passedInfo = passedStations[st.id];
                                const timeStr = passedInfo?.timestamp
                                  ? new Date(passedInfo.timestamp).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.'
                                  : '';

                                return (
                                  <button
                                    key={st.id || idx}
                                    type="button"
                                    onClick={() => handleToggleStationForReg(reg, st)}
                                    className={`relative w-7 h-7 rounded-full flex items-center justify-center transition-all cursor-pointer border ${
                                      isPassed
                                        ? 'bg-emerald-500 text-white border-emerald-600 shadow-2xs hover:bg-emerald-600 hover:scale-105 active:scale-95'
                                        : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200 hover:text-slate-600 hover:scale-105 active:scale-95'
                                    }`}
                                    title={`ฐานที่ ${idx + 1}: ${st.name} • ${isPassed ? `เข้าแล้ว (${timeStr})` : 'ยังไม่เข้า'} (คลิกเพื่อเปลี่ยนสถานะ)`}
                                  >
                                    <StationSvgIcon
                                      iconId={st.icon}
                                      className="w-3.5 h-3.5"
                                      strokeWidth={2}
                                    />
                                    {isPassed && (
                                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-white text-emerald-600 rounded-full flex items-center justify-center text-[9px] font-black shadow-xs leading-none">
                                        ✓
                                      </span>
                                    )}
                                  </button>
                                );
                              })}

                              {/* Quick Counter / Modal Opener */}
                              <button
                                type="button"
                                onClick={() => setStationModalReg(reg)}
                                className={`ml-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                                  isComplete
                                    ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200'
                                    : passedCount > 0
                                    ? 'text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200'
                                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                                }`}
                                title={`คลิกเพื่อดูรายละเอียดและเวลาเข้าฐานทั้งหมด (${passedCount}/${totalCount} ฐาน)`}
                              >
                                {passedCount}/{totalCount}
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                    )}

                    {hasCertificate && (
                      <td className="px-3 py-2 text-center border-r border-slate-100 whitespace-nowrap">
                        {isEditing ? (
                          <div className="flex items-center gap-2">
                            <label className="inline-flex items-center gap-1 cursor-pointer text-xs">
                              <input
                                type="checkbox"
                                checked={editStates[reg.id]?.certificateApproved || false}
                                onChange={(e) => handleInputChange(reg.id, 'certificateApproved', e.target.checked)}
                                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                              />
                              <span className="text-[11px] text-slate-600">อนุมัติ</span>
                            </label>
                            <input
                              type="url"
                              value={editStates[reg.id]?.certificateUrl || ''}
                              onChange={(e) => handleInputChange(reg.id, 'certificateUrl', e.target.value)}
                              placeholder="https://..."
                              className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded text-xs"
                            />
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-1.5">
                            {/* Checklist Mini Toggle Switch */}
                            <button
                              type="button"
                              onClick={() => handleToggleCertificateApproved(reg.id, reg.certificateApproved)}
                              className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                reg.certificateApproved ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                              title={reg.certificateApproved ? 'อนุมัติเกียรติบัตรแล้ว (คลิกเพื่อปิดสิทธิ์)' : 'คลิกเพื่ออนุมัติเกียรติบัตร'}
                            >
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                                  reg.certificateApproved ? 'translate-x-3' : 'translate-x-0.5'
                                }`}
                              />
                            </button>

                            {/* Template Certificate Preview Button (Available when mode is template AND template uploaded) */}
                            {activity?.certificateMode !== 'individual_link' && activity?.certificateTemplateUrl && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const certData = {
                                    templateUrl: activity.certificateTemplateUrl,
                                    fullName: reg.fullName,
                                    fullNameEn: reg.fullNameEn,
                                    projectName: activity.certificateProjectName || activity.name,
                                    dateText: activity.certificateDateText || '',
                                    certificateLayout: activity.certificateLayout || null
                                  };
                                  setCertPreview({ isOpen: true, data: certData, previewUrl: '', isGenerating: true });
                                  try {
                                    const url = await getCertificatePreviewDataUrl(certData);
                                    setCertPreview({ isOpen: true, data: certData, previewUrl: url, isGenerating: false });
                                  } catch (e) {
                                    console.error('Cert preview error:', e);
                                    setCertPreview(p => ({ ...p, isGenerating: false }));
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] transition-colors cursor-pointer ${
                                  reg.certificateApproved
                                    ? 'font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'font-normal bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200'
                                }`}
                                title={reg.certificateApproved ? 'ดูตัวอย่าง / ดาวน์โหลดใบประกาศ' : 'ดูตัวอย่างใบประกาศ (ยังไม่อนุมัติ)'}
                              >
                                <span>📜</span>
                                <span>ใบประกาศ</span>
                              </button>
                            )}

                            {reg.certificateUrl ? (
                              <>
                                <a
                                  href={reg.certificateUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-colors"
                                  title={reg.certificateUrl}
                                >
                                  <span>🔗</span>
                                  <span>เปิดดู</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => setCertModal({
                                    isOpen: true,
                                    regId: reg.id,
                                    studentName: reg.fullName,
                                    url: reg.certificateUrl || ''
                                  })}
                                  className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded transition-colors text-xs cursor-pointer"
                                  title="แก้ไขลิงก์เกียรติบัตร"
                                >
                                  ✏️
                                </button>
                              </>
                            ) : (
                              (activity?.certificateMode === 'individual_link' || !activity?.certificateTemplateUrl) && (
                                <button
                                  type="button"
                                  onClick={() => setCertModal({
                                    isOpen: true,
                                    regId: reg.id,
                                    studentName: reg.fullName,
                                    url: ''
                                  })}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs text-slate-500 hover:text-[#000946] bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                                >
                                  <span>+</span>
                                  <span>แนบลิงก์</span>
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </td>
                    )}

                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <button
                        onClick={() => handleDeleteRegistrant(reg.id)}
                        className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                        title="ลบรายชื่อ"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}

              {sortedRegistrants.length === 0 && (
                <tr>
                  <td colSpan={visibleColumnsCount} className="p-8 text-center text-slate-400 text-xs">
                    ยังไม่มีผู้ลงทะเบียนในกิจกรรมนี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Summary Modal */}
      {showSummary && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg border border-slate-300 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 flex justify-between items-center bg-slate-50">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">สรุปข้อมูลการลงทะเบียน</h3>
                <p className="text-xs text-slate-500">{activity?.name}</p>
              </div>
              <button
                onClick={() => setShowSummary(false)}
                className="w-6 h-6 flex items-center justify-center rounded text-slate-500 hover:bg-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="bg-slate-50 p-2.5 rounded border border-slate-200">
                  <span className="text-slate-500 block text-[11px]">ทั้งหมด</span>
                  <span className="text-base font-bold text-slate-900">{stats.total}</span>
                </div>
                <div className="bg-emerald-50 p-2.5 rounded border border-emerald-200">
                  <span className="text-emerald-700 block text-[11px]">เช็คอินแล้ว</span>
                  <span className="text-base font-bold text-emerald-800">{stats.byStatus['checked-in'] || 0}</span>
                </div>
                <div className="bg-amber-50 p-2.5 rounded border border-amber-200">
                  <span className="text-amber-700 block text-[11px]">รอคิว</span>
                  <span className="text-base font-bold text-amber-800">{stats.byStatus['waitlisted'] || 0}</span>
                </div>
                <div className="bg-indigo-50 p-2.5 rounded border border-indigo-200">
                  <span className="text-indigo-700 block text-[11px]">สอบสัมภาษณ์</span>
                  <span className="text-base font-bold text-indigo-800">{stats.byStatus['interviewing'] || 0}</span>
                </div>
                <div className="bg-purple-50 p-2.5 rounded border border-purple-200">
                  <span className="text-purple-700 block text-[11px]">สำเร็จ</span>
                  <span className="text-base font-bold text-purple-800">{stats.byStatus['completed'] || 0}</span>
                </div>
              </div>

              {/* Status Breakdown & Course Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3 bg-slate-50 rounded border border-slate-200 space-y-2">
                  <h4 className="font-semibold text-slate-800">แยกตามสถานะ</h4>
                  <div className="space-y-1.5">
                    {Object.entries(stats.byStatus).map(([status, count]) => (
                      <div key={status} className="flex justify-between items-center p-1.5 bg-white rounded border border-slate-200">
                        <StatusBadge status={status} />
                        <span className="font-semibold text-slate-700">{count} คน</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3 bg-slate-50 rounded border border-slate-200 space-y-2">
                  <h4 className="font-semibold text-slate-800">แยกตามหลักสูตร</h4>
                  <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-1">
                    {Object.entries(stats.byCourse).sort((a, b) => b[1] - a[1]).map(([course, count]) => (
                      <div key={course} className="flex justify-between items-center p-1.5 bg-white rounded border border-slate-200">
                        <span className="truncate max-w-[70%] text-slate-700">{course}</span>
                        <span className="font-semibold text-slate-800">{count} คน</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 text-xs">
              <button
                onClick={() => setShowSummary(false)}
                className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 rounded hover:bg-slate-100 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
              <CSVLink
                data={csvExportData}
                headers={csvExportHeaders}
                filename={`summary_registrants_${activityId}.csv`}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded"
              >
                Export ข้อมูลทั้งหมด
              </CSVLink>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Action Modal */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-lg border border-slate-300 max-w-md w-full p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{confirmModal.title}</h3>
            <div className="text-xs text-slate-600 whitespace-pre-line leading-relaxed font-sans">{confirmModal.message}</div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 bg-white border border-slate-200 text-slate-700 text-xs rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                onClick={confirmModal.onConfirm}
                className={`px-4 py-2 text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer ${
                  confirmModal.type === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#166E7C] hover:bg-[#0F5661]'
                }`}
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Examiner Scoring Modal */}
      <ExaminerScoringModal
        isOpen={Boolean(scoringRegistrant)}
        onClose={() => setScoringRegistrant(null)}
        registrant={scoringRegistrant}
        activity={activity}
        onScoreSaved={(updated) => {
          setRegistrants(prev => prev.map(r => r.id === updated.id ? updated : r));
        }}
      />

      {/* Quick Certificate Link Modal */}
      {certModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in" onClick={() => setCertModal(p => ({ ...p, isOpen: false }))}>
          <div className="bg-white p-5 rounded-2xl shadow-xl max-w-md w-full space-y-4 border border-slate-200" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <span>📜</span>
                <span>แนบลิงก์เกียรติบัตรรายบุคคล</span>
              </h3>
              <button
                type="button"
                onClick={() => setCertModal(p => ({ ...p, isOpen: false }))}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-600">
                ผู้สมัคร: <span className="font-semibold text-slate-900">{certModal.studentName}</span>
              </div>
              <div>
                <label className="block text-xs text-slate-600 font-medium mb-1">
                  URL ลิงก์เกียรติบัตร (เช่น Google Drive, PDF, หรือ Cloud Storage)
                </label>
                <input
                  type="url"
                  value={certModal.url}
                  onChange={e => setCertModal(p => ({ ...p, url: e.target.value }))}
                  placeholder="https://drive.google.com/file/d/..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-normal text-slate-800 outline-none focus:border-[#000946]"
                  autoFocus
                />
              </div>
              <p className="text-[11px] text-slate-400">
                เมื่อบันทึกแล้ว นักเรียนจะสามารถกดดูเกียรติบัตรของตนเองได้จากหน้ารายการลงทะเบียนทันที
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCertModal(p => ({ ...p, isOpen: false }))}
                className="px-3.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs rounded-lg transition-colors cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleSaveCertModal}
                className="px-4 py-1.5 bg-[#000946] hover:bg-[#00125e] text-white text-xs font-medium rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                บันทึกลิงก์
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Certificate Preview & Download Modal */}
      {certPreview.isOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in" onClick={() => setCertPreview(p => ({ ...p, isOpen: false }))}>
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-5 space-y-4 font-sans" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                  <span>📜</span>
                  <span>ตัวอย่างใบประกาศนียบัตร (Certificate Preview)</span>
                </h3>
                <p className="text-xs text-slate-500 font-normal">
                  ผู้เข้าร่วม: <span className="font-semibold text-slate-800">{certPreview.data?.fullNameEn || certPreview.data?.fullName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCertPreview(p => ({ ...p, isOpen: false }))}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-900 rounded-xl overflow-hidden p-2 flex items-center justify-center min-h-[220px] shadow-inner">
              {certPreview.isGenerating ? (
                <div className="text-white text-xs flex flex-col items-center gap-2">
                  <div className="w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin"></div>
                  <span>กำลังสร้างใบประกาศนียบัตร...</span>
                </div>
              ) : certPreview.previewUrl ? (
                <img
                  src={certPreview.previewUrl}
                  alt="Certificate Preview"
                  className="max-h-[380px] w-auto object-contain rounded shadow"
                />
              ) : (
                <span className="text-slate-400 text-xs">ไม่สามารถสร้างตัวอย่างได้</span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCertPreview(p => ({ ...p, isOpen: false }))}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg transition-colors cursor-pointer"
              >
                ปิด
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={certPreview.isGenerating || !certPreview.data}
                  onClick={() => downloadCertificatePNG(certPreview.data)}
                  className="px-3.5 py-1.5 bg-[#000946] hover:bg-[#00125e] text-white text-xs font-medium rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  ดาวน์โหลด PNG
                </button>
                <button
                  type="button"
                  disabled={certPreview.isGenerating || !certPreview.data}
                  onClick={() => downloadCertificatePDF(certPreview.data)}
                  className="px-3.5 py-1.5 bg-[#ff741f] hover:bg-[#e55e0b] text-white text-xs font-medium rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  ดาวน์โหลด PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Station Progress & Stamp Management Modal */}
      {stationModalReg && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in"
          onClick={() => setStationModalReg(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-lg w-full p-5 space-y-4 font-sans"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-[#000946] text-white flex items-center justify-center text-xs">
                    ⚡
                  </span>
                  <span>บันทึกสถานะฐานกิจกรรม</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ผู้เข้าร่วม: <strong className="text-slate-800">{stationModalReg.fullName}</strong>
                  {stationModalReg.studentId ? ` (${stationModalReg.studentId})` : ''}
                  {stationModalReg.course ? ` • ${stationModalReg.course}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStationModalReg(null)}
                className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full text-sm font-bold cursor-pointer transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Progress Bar & Quick Actions */}
            {(() => {
              const allStations = activity?.stations || [];
              const totalCount = allStations.length;
              const passedStations = stationModalReg.passedStations || {};
              const passedCount = allStations.filter(s => passedStations[s.id]?.passed).length;
              const percent = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;
              const isAllPassed = totalCount > 0 && passedCount === totalCount;

              return (
                <div className="space-y-3">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 font-medium">
                        ความคืบหน้า: <strong className={isAllPassed ? 'text-emerald-700' : 'text-slate-900'}>{passedCount} / {totalCount} ฐาน</strong>
                      </span>
                      <span className={`font-semibold ${isAllPassed ? 'text-emerald-600' : 'text-slate-700'}`}>
                        {percent}%
                      </span>
                    </div>
                    {/* Progress Track */}
                    <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          isAllPassed ? 'bg-emerald-500' : 'bg-[#FF741F]'
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>

                  {/* Batch Actions for Quick Stamp/Reset */}
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[11px] text-slate-500">คลิกที่แต่ละฐานเพื่อบันทึกผ่านหรือยกเลิก:</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleBatchSetAllStations(stationModalReg, true)}
                        className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-medium rounded transition-colors cursor-pointer"
                        title="ทำเครื่องหมายผ่านทุกฐานทันที"
                      >
                        ✓ ผ่านทุกฐาน
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBatchSetAllStations(stationModalReg, false)}
                        className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 text-[11px] font-medium rounded transition-colors cursor-pointer"
                        title="รีเซ็ตสถานะทุกฐาน"
                      >
                        รีเซ็ต
                      </button>
                    </div>
                  </div>

                  {/* Station List */}
                  <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {allStations.map((st, idx) => {
                      const isPassed = Boolean(passedStations[st.id]?.passed);
                      const passedInfo = passedStations[st.id];

                      return (
                        <div
                          key={st.id || idx}
                          onClick={() => handleToggleStationForReg(stationModalReg, st)}
                          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer ${
                            isPassed
                              ? 'bg-emerald-50/70 border-emerald-200 hover:bg-emerald-100/70'
                              : 'bg-white border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                                isPassed
                                  ? 'bg-emerald-500 text-white border-emerald-600 shadow-xs'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              <StationSvgIcon iconId={st.icon} className="w-5 h-5" />
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-800">
                                  {idx + 1}. {st.name}
                                </span>
                              </div>
                              {st.description && (
                                <p className="text-[11px] text-slate-500 line-clamp-1">{st.description}</p>
                              )}
                              {isPassed && passedInfo?.timestamp && (
                                <span className="text-[10px] text-emerald-600">
                                  ผ่านเมื่อ: {new Date(passedInfo.timestamp).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {isPassed ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-xs font-semibold border border-emerald-300">
                                <span>✓</span>
                                <span>ผ่านแล้ว</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-500 rounded-full text-xs border border-slate-200">
                                <span>○</span>
                                <span>ยังไม่ผ่าน</span>
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Modal Footer */}
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setStationModalReg(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Examiner Interview Scoring Modal */}
      {scoringRegistrant && (
        <ExaminerScoringModal
          isOpen={Boolean(scoringRegistrant)}
          onClose={() => setScoringRegistrant(null)}
          registrant={scoringRegistrant}
          candidate={scoringRegistrant}
          activity={activity}
          activityId={activityId}
          activityName={activity?.name}
          courseOptions={courseOptions}
          allChannels={activityChannels}
          writtenExamScore={scoringRegistrant?.writtenExamTotal ?? scoringRegistrant?.writtenExamScore ?? scoringRegistrant?.examScore}
          onScoreSaved={(updated) => {
            setRegistrants(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
            setScoringRegistrant(null);
            setMessage('✅ บันทึกผลการประเมินสัมภาษณ์เรียบร้อยแล้ว');
            setTimeout(() => setMessage(''), 3500);
          }}
          onSaveSuccess={(updated) => {
            if (updated) {
              setRegistrants(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
            }
            setScoringRegistrant(null);
          }}
        />
      )}

      {/* Written Exam Scoring Modal */}
      {writtenExamModalReg && (
        <WrittenExamScoringModal
          isOpen={Boolean(writtenExamModalReg)}
          onClose={() => setWrittenExamModalReg(null)}
          registrant={writtenExamModalReg}
          activity={activity}
          onScoreSaved={(updated) => {
            setRegistrants(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
            setWrittenExamModalReg(null);
            setMessage('✅ บันทึกคะแนนสอบข้อเขียนเรียบร้อยแล้ว');
            setTimeout(() => setMessage(''), 3500);
          }}
          onSaveSuccess={(updated) => {
            if (updated) {
              setRegistrants(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
            }
            setWrittenExamModalReg(null);
          }}
        />
      )}
    </div>
  );
}
