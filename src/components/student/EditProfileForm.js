'use client';

import { useState } from 'react';
import { updateStudentNationalId, isAdminManagedRecord } from '../../lib/studentService';

export default function EditProfileForm({ currentProfile, liffProfile, onProfileUpdated, onCancel }) {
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

    try {
      const trimmedNat = nationalId.trim().replace(/\D/g, '');
      const trimmedName = fullName.trim();
      const trimmedNameEn = fullNameEn.trim().toUpperCase() || null;
      const trimmedStd = studentId.trim() || null;

      const updated = await updateStudentNationalId({
        oldNationalId: currentProfile?.nationalId || null,
        newNationalId: trimmedNat,
        lineUserId: liffProfile?.userId || currentProfile?.lineUserId || null,
        preserveAdminData: true,
        profileData: {
          fullName: trimmedName,
          fullNameEn: trimmedNameEn,
          studentId: trimmedStd,
          lineDisplayName: liffProfile?.displayName || currentProfile?.lineDisplayName || null,
          linePictureUrl: liffProfile?.pictureUrl || currentProfile?.linePictureUrl || null
        }
      });

      onProfileUpdated({ ...currentProfile, ...updated, nationalId: trimmedNat });
    } catch (err) {
      setError(err.message || 'เกิดข้อผิดพลาดในการอัปเดตโปรไฟล์');
      console.error('Profile update error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
      <div className="bg-white p-6 md:p-8 rounded-2xl shadow-2xl max-w-md w-full border border-gray-100 font-sans">
        <h2 className="text-xl font-bold text-gray-900 mb-4">แก้ไขข้อมูลโปรไฟล์</h2>

        {isAdminManaged && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs leading-relaxed">
            ข้อมูลที่เจ้าหน้าที่ลงทะเบียนไว้จะถูกล็อกเพื่อป้องกันข้อมูลคลาดเคลื่อน (สามารถกรอกเติมเฉพาะช่องที่ยังว่างได้ หากต้องการแก้ไขข้อมูลเดิมกรุณาติดต่อเจ้าหน้าที่)
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="editFormFullNameEn" className="block text-sm font-semibold text-gray-800">
                NAME SURNAME (ENG)
              </label>
              <span className="text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                {lockFullNameEn ? 'ยืนยันโดยเจ้าหน้าที่' : 'ตัวพิมพ์ใหญ่'}
              </span>
            </div>
            <input
              id="editFormFullNameEn"
              type="text"
              value={fullNameEn}
              onChange={(e) => setFullNameEn(e.target.value.toUpperCase())}
              disabled={lockFullNameEn}
              className={`w-full p-3 border rounded-xl outline-none transition-all text-sm font-medium placeholder:text-slate-400 uppercase tracking-wide ${
                lockFullNameEn
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-gray-200 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="FIRSTNAME LASTNAME"
            />
            <p className="text-xs text-rose-600 mt-1 font-medium">
              * No title (Mr./Miss) - ไม่ต้องใส่คำนำหน้าชื่อ
            </p>
          </div>

          <div>
            <label htmlFor="editFullName" className="block text-sm font-medium text-gray-700 mb-1">
              ชื่อ-นามสกุล (ไทย) <span className="text-red-500">*</span>
            </label>
            <input
              id="editFullName"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              disabled={lockFullName}
              className={`w-full p-3 border rounded-xl outline-none transition-all text-sm font-normal placeholder:text-slate-400 ${
                lockFullName
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-gray-200 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="กรุณากรอกชื่อและนามสกุล"
            />
          </div>

          <div>
            <label htmlFor="editStudentId" className="block text-sm font-normal text-gray-700 mb-1">
              รหัสผู้สมัคร / รหัสนักศึกษา (ถ้ามี)
            </label>
            <input
              id="editStudentId"
              type="text"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              disabled={lockStudentId}
              className={`w-full p-3 border rounded-xl outline-none transition-all text-sm font-normal placeholder:text-slate-400 ${
                lockStudentId
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-gray-200 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="กรุณากรอกรหัสผู้สมัคร"
            />
          </div>

          <div>
            <label htmlFor="editNationalId" className="block text-sm font-normal text-gray-700 mb-1">
              เลขบัตรประชาชน (13 หลัก)
            </label>
            <input
              id="editNationalId"
              type="tel"
              value={nationalId}
              onChange={(e) => setNationalId(e.target.value)}
              required
              disabled={lockNationalId}
              pattern="\d{13}"
              className={`w-full p-3 border rounded-xl outline-none transition-all text-sm font-normal placeholder:text-slate-400 ${
                lockNationalId
                  ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                  : 'bg-white text-slate-900 border-gray-200 focus:ring-2 focus:ring-[#000946]/20 focus:border-[#000946]'
              }`}
              placeholder="เลขบัตรประชาชน 13 หลัก"
              maxLength={13}
            />
          </div>

          {error && (
            <div className="p-3 bg-red-50 text-red-700 text-sm font-normal rounded-xl border border-red-100">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 py-2.5 px-4 bg-gray-100 text-gray-700 font-normal rounded-xl hover:bg-gray-200 transition-colors text-sm"
            >
              {allFieldsLocked ? 'ปิดหน้าต่าง' : 'ยกเลิก'}
            </button>
            {!allFieldsLocked && (
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 py-2.5 px-4 bg-[#000946] text-white font-normal rounded-xl hover:bg-[#00125e] disabled:bg-gray-300 transition-all text-sm shadow-md"
              >
                {isSubmitting ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}