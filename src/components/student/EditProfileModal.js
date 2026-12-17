'use client';

import { useState } from 'react';
import { updateStudentNationalId, isAdminManagedRecord } from '../../lib/studentService';

export default function EditProfileModal({ currentProfile, liffProfile, onProfileUpdated, onCancel }) {
  const [fullName, setFullName] = useState(currentProfile?.fullName || '');
  const [fullNameEn, setFullNameEn] = useState(currentProfile?.fullNameEn || '');
  const [studentId, setStudentId] = useState(currentProfile?.studentId || '');
  const [nationalId, setNationalId] = useState(currentProfile?.nationalId || '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isAdminManaged = isAdminManagedRecord(currentProfile);
  const lockFullName = isAdminManaged && Boolean(currentProfile?.fullName?.trim());
  const lockFullNameEn = isAdminManaged && Boolean(currentProfile?.fullNameEn?.trim());
  const lockStudentId = isAdminManaged && Boolean(currentProfile?.studentId?.trim());
  const lockNationalId = isAdminManaged && Boolean(currentProfile?.nationalId?.trim());
  const allFieldsLocked = lockFullName && lockFullNameEn && lockStudentId && lockNationalId;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError('');
    
    const trimmedFullName = fullName.trim();
    const trimmedFullNameEn = fullNameEn.trim().toUpperCase();
    const trimmedNationalId = nationalId.trim().replace(/\D/g, '');
    const trimmedStudentId = studentId.trim() || null;

    if (!trimmedFullName) {
      setError('กรุณากรอกชื่อ-นามสกุล (ไทย)');
      setIsSubmitting(false);
      return;
    }

    if (trimmedNationalId.length !== 13 || !/^\d{13}$/.test(trimmedNationalId)) {
      setError('เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก');
      setIsSubmitting(false);
      return;
    }

    try {
      const lineUserId = liffProfile?.userId || currentProfile?.lineUserId || null;
      const oldNationalId = currentProfile?.nationalId || null;

      const profilePayload = {
        fullName: trimmedFullName,
        fullNameEn: trimmedFullNameEn || null,
        studentId: trimmedStudentId,
        lineDisplayName: liffProfile?.displayName || currentProfile?.lineDisplayName || null,
        linePictureUrl: liffProfile?.pictureUrl || currentProfile?.linePictureUrl || null
      };

      // ทำการอัปเดตโปรไฟล์และ Cascade เลขบัตรประชาชน โดยไม่เขียนทับข้อมูลที่เจ้าหน้าที่ลงทะเบียนไว้
      const updated = await updateStudentNationalId({
        oldNationalId,
        newNationalId: trimmedNationalId,
        lineUserId,
        profileData: profilePayload,
        preserveAdminData: true
      });

      onProfileUpdated({
        ...currentProfile,
        ...updated,
        nationalId: trimmedNationalId
      });
    } catch (err) {
      setError(err.message || "เกิดข้อผิดพลาดในการบันทึกโปรไฟล์");
      console.error("Profile update error:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
      <div className="bg-white p-6 rounded-2xl shadow-2xl max-w-md w-full max-h-screen overflow-y-auto border border-slate-100 font-sans">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-bold text-slate-900">
            {currentProfile ? 'แก้ไขโปรไฟล์' : 'ตั้งค่าโปรไฟล์'}
          </h2>
          <button 
            onClick={onCancel}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        
        {isAdminManaged && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs leading-relaxed">
            ข้อมูลที่เจ้าหน้าที่ลงทะเบียนไว้จะถูกล็อกเพื่อป้องกันข้อมูลคลาดเคลื่อน (สามารถกรอกเติมเฉพาะช่องที่ยังว่างได้ หากต้องการแก้ไขข้อมูลเดิมกรุณาติดต่อเจ้าหน้าที่)
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="editFullNameEn" className="block text-sm font-semibold text-slate-800">
                NAME SURNAME (ENG)
              </label>
              <span className="text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                {lockFullNameEn ? 'ยืนยันโดยเจ้าหน้าที่' : 'ตัวพิมพ์ใหญ่'}
              </span>
            </div>
            <input 
              id="editFullNameEn" 
              type="text" 
              value={fullNameEn} 
              onChange={(e) => setFullNameEn(e.target.value.toUpperCase())} 
              disabled={lockFullNameEn}
              className={`w-full p-3 border rounded-xl outline-none placeholder:text-slate-400 font-medium text-sm transition-all uppercase tracking-wide ${
                lockFullNameEn
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-slate-300 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="FIRSTNAME LASTNAME"
            />
            <p className="text-xs text-rose-600 mt-1 font-medium">
              * No title (Mr./Miss) - ไม่ต้องใส่คำนำหน้าชื่อ
            </p>
          </div>

          <div>
            <label htmlFor="editFullName" className="block text-sm font-medium text-slate-700 mb-1">
              ชื่อ-นามสกุล (ไทย) <span className="text-red-500">*</span>
            </label>
            <input 
              id="editFullName" 
              type="text" 
              value={fullName} 
              onChange={(e) => setFullName(e.target.value)} 
              required 
              disabled={lockFullName}
              className={`w-full p-3 border rounded-xl outline-none placeholder:text-slate-400 font-normal text-sm transition-all ${
                lockFullName
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-slate-300 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="กรุณากรอกชื่อและนามสกุล"
            />
          </div>
          
          <div>
            <label htmlFor="editStudentId" className="block text-sm font-normal text-slate-700 mb-1">
              รหัสผู้สมัคร (ไม่บังคับ)
            </label>
            <input 
              id="editStudentId" 
              type="text" 
              value={studentId} 
              onChange={(e) => setStudentId(e.target.value)} 
              disabled={lockStudentId}
              className={`w-full p-3 border rounded-xl outline-none placeholder:text-slate-400 font-normal text-sm transition-all ${
                lockStudentId
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-slate-300 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="กรุณากรอกรหัสผู้สมัคร (หากมี)"
            />
          </div>
          
          <div>
            <label htmlFor="editNationalId" className="block text-sm font-normal text-slate-700 mb-1">
              เลขบัตรประชาชน (13 หลัก) <span className="text-red-500">*</span>
            </label>
            <input 
              id="editNationalId" 
              type="tel" 
              value={nationalId} 
              onChange={(e) => setNationalId(e.target.value)} 
              required 
              disabled={lockNationalId}
              pattern="\d{13}" 
              className={`w-full p-3 border rounded-xl outline-none placeholder:text-slate-400 font-normal text-sm tracking-wide transition-all ${
                lockNationalId
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-slate-300 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="กรุณากรอกเลขบัตรประชาชน"
            />
          </div>
          
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-normal">
              {error}
            </div>
          )}
          
          <div className="flex gap-3 pt-2">
            <button 
              type="button" 
              onClick={onCancel}
              className="flex-1 py-3 px-4 bg-slate-100 text-slate-700 font-normal rounded-xl hover:bg-slate-200 transition-colors text-sm"
            >
              {allFieldsLocked ? 'ปิดหน้าต่าง' : 'ยกเลิก'}
            </button>
            {!allFieldsLocked && (
              <button 
                type="submit" 
                disabled={isSubmitting}
                className="flex-1 py-3 px-4 bg-[#000946] hover:bg-[#00125e] text-white font-normal rounded-xl shadow-sm hover:shadow transition-all disabled:bg-slate-300 text-sm"
              >
                {isSubmitting ? 'กำลังบันทึก...' : 'บันทึก'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}