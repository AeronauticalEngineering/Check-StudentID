'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { db } from '../lib/firebase';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';

export default function WrittenExamScoringModal({
  isOpen,
  onClose,
  registrant,
  activity,
  onScoreSaved,
  onSaveSuccess
}) {
  const [subjects, setSubjects] = useState([]);
  const [notes, setNotes] = useState('');
  const [saveAsActivityDefault, setSaveAsActivityDefault] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState('');

  const lastCandidateIdRef = useRef(null);
  const wasOpenRef = useRef(false);

  // Initialize or reset form state when modal opens or candidate changes
  useEffect(() => {
    if (!isOpen || !registrant) {
      if (!isOpen) {
        lastCandidateIdRef.current = null;
        wasOpenRef.current = false;
      }
      return;
    }

    const candidateId = registrant.id || registrant.docId;
    const isNewOpen = !wasOpenRef.current && isOpen;
    const isDifferentCandidate = lastCandidateIdRef.current !== candidateId;

    if (isNewOpen || isDifferentCandidate) {
      wasOpenRef.current = true;
      lastCandidateIdRef.current = candidateId;
      setMessage('');

      // Check existing subjects on registrant
      if (Array.isArray(registrant.writtenExamSubjects) && registrant.writtenExamSubjects.length > 0) {
        setSubjects(registrant.writtenExamSubjects.map(s => ({
          id: s.id || `subj_${Math.random().toString(36).substring(2, 9)}`,
          name: s.name || '',
          maxScore: Number(s.maxScore !== undefined ? s.maxScore : 100),
          score: s.score !== undefined && s.score !== null ? s.score : ''
        })));
        setNotes(registrant.writtenExamNotes || '');
      } else {
        // Fallback to activity default subjects
        const defaultActivitySubjects =
          activity?.writtenExamConfig?.subjects ||
          activity?.writtenExamSubjects ||
          [];

        if (Array.isArray(defaultActivitySubjects) && defaultActivitySubjects.length > 0) {
          setSubjects(defaultActivitySubjects.map(s => ({
            id: s.id || `subj_${Math.random().toString(36).substring(2, 9)}`,
            name: s.name || '',
            maxScore: Number(s.maxScore !== undefined ? s.maxScore : 100),
            score: ''
          })));
        } else {
          // Suggested default subjects based on standard aviation/general exams
          const initialExamScore =
            registrant.writtenExamScore !== undefined && registrant.writtenExamScore !== null && String(registrant.writtenExamScore).trim() !== ''
              ? Number(registrant.writtenExamScore)
              : registrant.examScore !== undefined && registrant.examScore !== null && String(registrant.examScore).trim() !== ''
              ? Number(registrant.examScore)
              : null;

          if (initialExamScore !== null && !isNaN(initialExamScore)) {
            setSubjects([
              { id: 'subj_1', name: 'คะแนนสอบข้อเขียนรวม', maxScore: 100, score: initialExamScore }
            ]);
          } else {
            setSubjects([
              { id: 'subj_1', name: 'คณิตศาสตร์', maxScore: 100, score: '' },
              { id: 'subj_2', name: 'วิทยาศาสตร์', maxScore: 100, score: '' },
              { id: 'subj_3', name: 'ภาษาอังกฤษ', maxScore: 100, score: '' },
              { id: 'subj_4', name: 'การบิน / ความถนัด', maxScore: 100, score: '' }
            ]);
          }
        }
        setNotes(registrant.writtenExamNotes || '');
      }
    }
  }, [isOpen, registrant?.id, activity]);

  // Handle Score Input Change
  const handleScoreChange = (subjectId, val, maxLimit) => {
    if (val === '') {
      setSubjects(prev => prev.map(s => s.id === subjectId ? { ...s, score: '' } : s));
      return;
    }
    const num = Number(val);
    const clamped = Math.max(0, Math.min(Number(maxLimit) || 100, isNaN(num) ? 0 : num));
    setSubjects(prev => prev.map(s => s.id === subjectId ? { ...s, score: clamped } : s));
  };

  // Handle Max Score Change
  const handleMaxScoreChange = (subjectId, val) => {
    const num = Math.max(1, Number(val) || 1);
    setSubjects(prev => prev.map(s => {
      if (s.id === subjectId) {
        const adjustedScore = s.score !== '' ? Math.min(s.score, num) : '';
        return { ...s, maxScore: num, score: adjustedScore };
      }
      return s;
    }));
  };

  // Handle Subject Name Change
  const handleSubjectNameChange = (subjectId, name) => {
    setSubjects(prev => prev.map(s => s.id === subjectId ? { ...s, name } : s));
  };

  // Add a new Subject
  const handleAddSubject = () => {
    const nextNum = subjects.length + 1;
    setSubjects(prev => [
      ...prev,
      {
        id: `subj_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        name: `วิชาที่ ${nextNum}`,
        maxScore: 100,
        score: ''
      }
    ]);
  };

  // Remove a Subject
  const handleRemoveSubject = (subjectId) => {
    if (subjects.length <= 1) {
      alert('ต้องมีอย่างน้อย 1 รายวิชา');
      return;
    }
    setSubjects(prev => prev.filter(s => s.id !== subjectId));
  };

  // Manual Reset
  const handleReset = () => {
    if (!window.confirm('คุณต้องการรีเซ็ตคะแนนข้อเขียนที่กำลังกรอกใช่หรือไม่?')) return;
    setSubjects(prev => prev.map(s => ({ ...s, score: '' })));
    setNotes('');
    setMessage('↺ รีเซ็ตคะแนนเรียบร้อยแล้ว');
    setTimeout(() => setMessage(''), 3000);
  };

  // Calculations
  const { totalScore, maxTotalScore } = useMemo(() => {
    let sumScore = 0;
    let sumMax = 0;
    subjects.forEach(s => {
      sumScore += Number(s.score) || 0;
      sumMax += Number(s.maxScore) || 0;
    });
    return {
      totalScore: Math.round(sumScore * 100) / 100,
      maxTotalScore: Math.round(sumMax * 100) / 100
    };
  }, [subjects]);

  const percentage = useMemo(() => {
    if (maxTotalScore <= 0) return 0;
    return Math.round((totalScore / maxTotalScore) * 1000) / 10;
  }, [totalScore, maxTotalScore]);

  // Save to Firestore
  const handleSave = async () => {
    const regId = registrant?.id || registrant?.docId;
    if (!regId) return;

    // Validate that subjects have names
    const emptyName = subjects.find(s => !s.name || !s.name.trim());
    if (emptyName) {
      setMessage('⚠️ กรุณาระบุชื่อวิชาให้ครบทุกช่อง');
      return;
    }

    setIsSaving(true);
    setMessage('');

    try {
      const sanitizedSubjects = subjects.map((s, idx) => ({
        id: s.id || `subj_${idx + 1}`,
        name: s.name.trim(),
        maxScore: Number(s.maxScore) || 100,
        score: Number(s.score) || 0
      }));

      const regUpdateFields = {
        writtenExamScore: totalScore,
        writtenExamTotal: totalScore,
        writtenExamMaxTotal: maxTotalScore,
        writtenExamSubjects: sanitizedSubjects,
        writtenExamNotes: notes.trim(),
        writtenExamUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      const regRef = doc(db, 'registrations', regId);
      await updateDoc(regRef, regUpdateFields);

      // Optionally sync subjects as default for this activity
      const actId = activity?.id || registrant?.activityId;
      if (saveAsActivityDefault && actId) {
        try {
          const actSubjects = sanitizedSubjects.map(s => ({
            id: s.id,
            name: s.name,
            maxScore: s.maxScore
          }));
          await updateDoc(doc(db, 'activities', actId), {
            writtenExamSubjects: actSubjects,
            writtenExamConfig: { subjects: actSubjects },
            updatedAt: serverTimestamp()
          });
        } catch (actErr) {
          console.warn('Could not save written exam default subjects to activity:', actErr);
        }
      }

      setMessage('✅ บันทึกคะแนนสอบข้อเขียนเรียบร้อยแล้ว');

      const updatedPayload = {
        ...registrant,
        id: regId,
        writtenExamScore: totalScore,
        writtenExamTotal: totalScore,
        writtenExamMaxTotal: maxTotalScore,
        writtenExamSubjects: sanitizedSubjects,
        writtenExamNotes: notes.trim()
      };

      if (onScoreSaved) onScoreSaved(updatedPayload);
      if (onSaveSuccess) onSaveSuccess(updatedPayload);

      setTimeout(() => {
        onClose();
      }, 700);
    } catch (error) {
      console.error('Error saving written exam score:', error);
      setMessage(`❌ เกิดข้อผิดพลาด: ${error.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen || !registrant) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 md:p-6 font-sans">
      <div
        className="bg-white rounded-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#000946] text-white flex items-center justify-between border-b border-[#000946]">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">📝</span>
            <div>
              <h2 className="text-sm sm:text-base font-bold tracking-wide text-white">
                บันทึกคะแนนสอบข้อเขียน: {registrant.fullName || 'ผู้สมัคร'}
              </h2>
              <p className="text-xs sm:text-sm font-normal text-slate-300">
                คิว: {registrant.displayQueueNumber || '-'} • บัตร ปชช: {registrant.nationalId || '-'} • รหัส: {registrant.studentId || '-'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center text-sm font-normal transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 text-sm text-slate-800">
          {/* Top Info & Score Summary Strip */}
          <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="border-b sm:border-b-0 sm:border-r border-slate-200 pb-2 sm:pb-0 pr-2">
              <span className="text-xs text-slate-500 font-normal block">หมายเลขคิว</span>
              <span className="text-lg font-bold text-[#000946]">
                {registrant.displayQueueNumber || '-'}
              </span>
            </div>
            <div className="border-b sm:border-b-0 sm:border-r border-slate-200 pb-2 sm:pb-0 pr-2">
              <span className="text-xs text-slate-500 font-normal block">หลักสูตร / ประเภท</span>
              <span className="font-semibold text-slate-800 truncate block text-xs mt-0.5">
                {registrant.course || '-'} {registrant.quota ? `(${registrant.quota})` : ''}
              </span>
            </div>
            <div className="sm:border-r border-slate-200 pr-2">
              <span className="text-xs text-slate-500 font-normal block">จำนวนวิชา</span>
              <span className="text-lg font-bold text-slate-800">
                {subjects.length} วิชา
              </span>
            </div>
            <div className="bg-amber-50/80 rounded-lg p-1.5 border border-amber-200 flex flex-col justify-center">
              <span className="text-xs font-semibold text-amber-800 block">รวมคะแนนสอบข้อเขียน</span>
              <span className="text-lg font-bold text-amber-950 mt-0.5">
                {totalScore} / {maxTotalScore}
                <span className="text-xs font-normal text-amber-700 ml-1">({percentage}%)</span>
              </span>
            </div>
          </div>

          {/* Legacy total-only score notice (when imported without subject breakdown) */}
          {(!Array.isArray(registrant.writtenExamSubjects) || registrant.writtenExamSubjects.length === 0) &&
            registrant.writtenExamScore !== undefined &&
            registrant.writtenExamScore !== null &&
            String(registrant.writtenExamScore).trim() !== '' &&
            String(registrant.writtenExamScore).trim() !== '-' && (
            <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-center justify-between gap-2">
              <span>
                พบคะแนนสอบข้อเขียนรวมเดิม <strong>{registrant.writtenExamScore} คะแนน</strong> (ยังไม่มีรายละเอียดแยกรายวิชา) กรุณากรอกคะแนนแต่ละวิชาด้านล่างแล้วกดบันทึก
              </span>
            </div>
          )}

          {/* Subjects Card */}
          <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-wrap gap-2">
              <div>
                <span className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <span>📚 รายวิชาสอบข้อเขียน</span>
                  <span className="px-2 py-0.5 text-xs bg-slate-100 text-slate-600 rounded-full font-normal">
                    {subjects.length} วิชา
                  </span>
                </span>
                <span className="text-xs text-slate-500 block mt-0.5">
                  ระบุชื่อวิชา คะแนนเต็ม และคะแนนที่ได้ของแต่ละวิชา
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="font-bold text-amber-900 bg-amber-50 px-3 py-1 rounded-xl border border-amber-200 text-sm">
                  รวม: {totalScore} / {maxTotalScore} คะแนน
                </span>
                <button
                  type="button"
                  onClick={handleAddSubject}
                  className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-lg border border-indigo-200 transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>+</span>
                  <span>เพิ่มวิชา</span>
                </button>
              </div>
            </div>

            {/* Subjects List */}
            <div className="space-y-2.5 pt-1">
              {subjects.map((subj, idx) => (
                <div
                  key={subj.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 bg-slate-50 rounded-xl border border-slate-200 hover:border-slate-300 transition-colors"
                >
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="text-slate-400 font-bold w-5 text-sm shrink-0">{idx + 1}.</span>
                    <input
                      type="text"
                      value={subj.name}
                      onChange={e => handleSubjectNameChange(subj.id, e.target.value)}
                      placeholder="ระบุชื่อวิชา เช่น คณิตศาสตร์"
                      className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:border-[#000946] focus:ring-2 focus:ring-[#000946]/10"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-3 shrink-0">
                    {/* Max Score Input */}
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-slate-500 font-normal">เต็ม:</span>
                      <input
                        type="number"
                        min="1"
                        value={subj.maxScore}
                        onChange={e => handleMaxScoreChange(subj.id, e.target.value)}
                        className="w-16 px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-center font-bold text-slate-800 text-sm outline-none focus:border-[#000946]"
                      />
                    </div>

                    {/* Obtained Score Input */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-700">ได้:</span>
                      <input
                        type="number"
                        min="0"
                        max={subj.maxScore}
                        value={subj.score}
                        onChange={e => handleScoreChange(subj.id, e.target.value, subj.maxScore)}
                        placeholder="0"
                        className="w-20 px-3 py-1.5 bg-white border border-amber-300 rounded-xl text-center font-bold text-amber-900 text-sm outline-none focus:border-[#000946] focus:ring-2 focus:ring-[#000946]/10 shadow-xs"
                      />
                      <span className="text-xs text-slate-500 font-normal">/ {subj.maxScore}</span>
                    </div>

                    {/* Remove Subject Button */}
                    <button
                      type="button"
                      onClick={() => handleRemoveSubject(subj.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-slate-200 text-sm transition-colors cursor-pointer"
                      title="ลบวิชานี้"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Notes & Activity Preset Sync */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                ข้อเสนอแนะ / ความเห็นเพิ่มเติม (ถ้ามี)
              </label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="เช่น ผลคะแนนผ่านเกณฑ์มาตรฐาน, สอบแก้ตัววิชาคณิตศาสตร์"
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl outline-none focus:border-[#000946] focus:ring-2 focus:ring-[#000946]/10 text-sm font-normal text-slate-900 placeholder:text-slate-400"
              />
            </div>

            {activity?.id && (
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <input
                  type="checkbox"
                  checked={saveAsActivityDefault}
                  onChange={e => setSaveAsActivityDefault(e.target.checked)}
                  className="rounded text-[#000946] focus:ring-[#000946] w-4 h-4 cursor-pointer"
                />
                <span>
                  บันทึกโครงสร้างรายวิชาชุดนี้ ({subjects.length} วิชา) เป็นรายวิชาเริ่มต้นของกิจกรรมนี้ด้วย (สำหรับนักเรียนทุกคน)
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Message notification */}
        {message && (
          <div className={`mx-4 mb-2 p-3 rounded-xl text-xs sm:text-sm font-normal border ${
            message.includes('✅') || message.includes('เรียบร้อย')
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}>
            {message}
          </div>
        )}

        {/* Modal Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="px-3.5 py-2 bg-white hover:bg-red-50 text-slate-600 hover:text-red-600 text-xs sm:text-sm rounded-xl border border-slate-300 hover:border-red-300 font-normal transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
            title="รีเซ็ตคะแนนที่กำลังกรอก"
          >
            <span>รีเซ็ตคะแนน</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm rounded-xl border border-slate-300 font-normal transition-colors cursor-pointer"
            >
              ปิดหน้าต่าง
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-5 py-2 bg-[#000946] hover:bg-[#000946]/90 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-all active:scale-95 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              {isSaving ? 'กำลังบันทึก...' : 'บันทึกคะแนนข้อเขียน'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

