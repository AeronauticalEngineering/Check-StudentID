import { db } from './firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';

const COLLECTION_NAME = 'studentProfiles';

/**
 * ตรวจสอบว่าข้อมูลโปรไฟล์หรือการลงทะเบียนนี้ถูกสร้าง/นำเข้าโดยเจ้าหน้าที่หรือไม่
 * @param {object|null} record
 * @returns {boolean}
 */
export function isAdminManagedRecord(record) {
  if (!record) return false;
  if (record.isAdminManaged === true) return true;
  if (String(record.importedFrom || '').toLowerCase().startsWith('admin')) return true;
  if (String(record.registeredBy || '').toLowerCase().startsWith('admin')) return true;
  if (record.source === 'registration_link' || String(record.source || '').toLowerCase().startsWith('admin')) return true;
  return false;
}

const pickNonEmpty = (...values) => {
  for (const v of values) {
    if (v !== undefined && v !== null) {
      const s = String(v).trim();
      if (s !== '' && s !== '-') return s;
    }
  }
  return null;
};

/**
 * ค้นหาข้อมูลเดิมจากเลขบัตรประชาชน 13 หลัก (ใช้ตรวจสอบก่อนผูก LINE เพื่อยืนยันตัวตนและไม่ทับข้อมูลเดิม)
 * @param {string} nationalId
 * @param {string|null} currentLineUserId
 * @returns {Promise<object|null>}
 */
export async function lookupExistingStudentByNationalId(nationalId, currentLineUserId = null) {
  const trimmedNationalId = nationalId?.trim();
  if (!trimmedNationalId || trimmedNationalId.length !== 13 || !/^\d{13}$/.test(trimmedNationalId)) {
    throw new Error('เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก');
  }

  // 1. ค้นหาจาก studentProfiles
  const profileSnap = await getDocs(
    query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmedNationalId))
  );

  let foundProfile = null;
  profileSnap.forEach(d => {
    const data = { id: d.id, ...d.data() };
    if (data.lineUserId && currentLineUserId && data.lineUserId !== currentLineUserId) {
      throw new Error('เลขประจำตัวประชาชนนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว หากมีข้อสงสัยกรุณาติดต่อเจ้าหน้าที่');
    }
    if (!foundProfile || isAdminManagedRecord(data)) {
      foundProfile = data;
    }
  });

  // 2. ค้นหาจาก registrations
  const regSnap = await getDocs(
    query(collection(db, 'registrations'), where('nationalId', '==', trimmedNationalId))
  );

  let foundAdminReg = null;
  let foundAnyReg = null;
  regSnap.forEach(d => {
    const data = { id: d.id, ...d.data() };
    if (data.lineUserId && currentLineUserId && data.lineUserId !== currentLineUserId) {
      throw new Error('เลขประจำตัวประชาชนนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว หากมีข้อสงสัยกรุณาติดต่อเจ้าหน้าที่');
    }
    if (!foundAnyReg) foundAnyReg = data;
    if (!foundAdminReg && isAdminManagedRecord(data)) foundAdminReg = data;
  });

  const bestReg = foundAdminReg || foundAnyReg;
  if (!foundProfile && !bestReg) {
    return null;
  }

  return {
    nationalId: trimmedNationalId,
    fullName: pickNonEmpty(foundAdminReg?.fullName, foundProfile?.fullName, bestReg?.fullName),
    fullNameEn: pickNonEmpty(foundAdminReg?.fullNameEn, foundProfile?.fullNameEn, bestReg?.fullNameEn),
    studentId: pickNonEmpty(foundAdminReg?.studentId, foundProfile?.studentId, bestReg?.studentId),
    isAdminManaged: Boolean(isAdminManagedRecord(foundProfile) || isAdminManagedRecord(bestReg)),
    registrationsCount: regSnap.size
  };
}

/**
 * ค้นหาโปรไฟล์นักเรียนจาก LINE User ID หรือ National ID
 * รองรับทั้ง Document ID ที่เป็น lineUserId หรือฟิลด์ nationalId
 * @param {string} lineUserId 
 * @param {string} nationalId 
 * @returns {Promise<object|null>}
 */
export async function getStudentProfile(lineUserId, nationalId = null) {
  try {
    // 1. ค้นหาจาก Document ID (กรณีใช้ lineUserId เป็น Doc ID)
    if (lineUserId) {
      const docRef = doc(db, COLLECTION_NAME, lineUserId);
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        return { id: docSnap.id, ...docSnap.data() };
      }

      // ค้นหาจากฟิลด์ lineUserId
      const qLine = query(collection(db, COLLECTION_NAME), where('lineUserId', '==', lineUserId), limit(1));
      const lineSnap = await getDocs(qLine);
      if (!lineSnap.empty) {
        const found = lineSnap.docs[0];
        return { id: found.id, ...found.data() };
      }
    }

    // 2. ค้นหาจากฟิลด์ nationalId
    if (nationalId) {
      const trimmed = nationalId.trim();
      const qNat = query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmed), limit(1));
      const natSnap = await getDocs(qNat);
      if (!natSnap.empty) {
        const found = natSnap.docs[0];
        return { id: found.id, ...found.data() };
      }
    }

    return null;
  } catch (error) {
    console.error('Error in getStudentProfile:', error);
    throw error;
  }
}

/**
 * ค้นหานักเรียนจากเลขบัตรประชาชน 13 หลัก
 * @param {string} nationalId 
 * @returns {Promise<object|null>}
 */
export async function findStudentByNationalId(nationalId) {
  if (!nationalId) return null;
  const trimmed = nationalId.trim();
  const q = query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmed), limit(1));
  const snapshot = await getDocs(q);
  if (!snapshot.empty) {
    const d = snapshot.docs[0];
    return { id: d.id, ...d.data() };
  }
  return null;
}

/**
 * ตรวจสอบว่าเลขประจำตัวประชาชนซ้ำซ้อนกับผู้ใช้อื่นในระบบหรือไม่
 * @param {string} nationalId - เลขประจำตัวประชาชน 13 หลัก
 * @param {string|object} [excludeParam] - Document ID หรือ Object { excludeDocId, currentLineUserId, oldNationalId }
 * @param {string} [legacyCurrentLineUserId] - รองรับ parameter ลำดับที่ 3 กรณีส่งแบบเดิม
 * @returns {Promise<boolean>} คืนค่า true หากพบว่าซ้ำซ้อนกับผู้ใช้อื่นจริง
 */
export async function checkDuplicateNationalId(nationalId, excludeParam = null, legacyCurrentLineUserId = null) {
  if (!nationalId) return false;
  const trimmed = nationalId.trim();

  let excludeDocId = null;
  let currentLineUserId = null;
  let oldNationalId = null;

  if (excludeParam && typeof excludeParam === 'object') {
    excludeDocId = excludeParam.excludeDocId || null;
    currentLineUserId = excludeParam.currentLineUserId || null;
    oldNationalId = excludeParam.oldNationalId || null;
  } else if (typeof excludeParam === 'string') {
    excludeDocId = excludeParam;
    currentLineUserId = legacyCurrentLineUserId || (excludeParam.startsWith('U') ? excludeParam : null);
  }

  // หากเลขบัตรประชาชนไม่ได้เปลี่ยน ไม่ถือว่าซ้ำซ้อนกับตัวเอง
  if (oldNationalId && oldNationalId.trim() === trimmed) {
    return false;
  }

  const q = query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmed));
  const snap = await getDocs(q);
  if (snap.empty) return false;

  for (const docSnap of snap.docs) {
    const data = docSnap.data();

    // 1. ถ้าเป็น doc เดียวกันกับ doc ที่กำลังยกเว้น (excludeDocId)
    if (excludeDocId && docSnap.id === excludeDocId) {
      continue;
    }

    // 2. ถ้า doc นี้ผูกกับ LINE ID ปัจจุบันอยู่แล้ว ถือว่าเป็นเจ้าของคนเดียวกัน
    if (currentLineUserId && (docSnap.id === currentLineUserId || data.lineUserId === currentLineUserId)) {
      continue;
    }

    // 3. ถ้า doc นี้ยังไม่มีการผูก LINE (!data.lineUserId หรือเป็น empty string)
    // ถือว่าเป็นโปรไฟล์ที่นำเข้าจาก CSV หรือสร้างโดย Admin ซึ่งรอนักเรียนมาเชื่อมต่อ
    // จึงไม่ถือว่า "ซ้ำซ้อนกับผู้ใช้อื่น" ในกรณีที่นักเรียนกำลังผูก LINE หรือ Admin กำลังแก้ไขข้อมูล
    if (!data.lineUserId) {
      continue;
    }

    // 4. ถ้า doc นี้ผูกกับ LINE User ID คนอื่นแล้วอย่างชัดเจน
    if (data.lineUserId && (!currentLineUserId || data.lineUserId !== currentLineUserId)) {
      return true; // ซ้ำซ้อนกับผู้ใช้อื่นจริง!
    }
  }

  return false;
}

/**
 * ดึงรายการโปรไฟล์นักเรียนทั้งหมดในระบบ (สำหรับ Admin)
 * @returns {Promise<Array<object>>}
 */
export async function getAllStudentProfiles() {
  try {
    const snap = await getDocs(collection(db, COLLECTION_NAME));
    return snap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      createdAtDate: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : null,
      updatedAtDate: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : null
    }));
  } catch (error) {
    console.error('Error in getAllStudentProfiles:', error);
    throw error;
  }
}

/**
 * บันทึกหรืออัปเดตข้อมูลโปรไฟล์นักเรียน
 * @param {object} studentData
 * @param {string} studentData.nationalId - เลขบัตรประชาชน 13 หลัก (จำเป็น)
 * @param {string} studentData.fullName - ชื่อ-สกุล (จำเป็น)
 * @param {string} [studentData.studentId] - รหัสนักศึกษา / รหัสผู้สมัคร
 * @param {string} [studentData.lineUserId] - LINE User ID
 * @param {string} [studentData.lineDisplayName] - ชื่อแสดงใน LINE
 * @param {string} [studentData.linePictureUrl] - รูปโปรไฟล์ LINE
 * @param {string} [studentData.source] - แหล่งที่มา (เช่น 'liff_setup', 'admin_import')
 * @returns {Promise<object>}
 */
export async function upsertStudentProfile({
  nationalId,
  fullName,
  fullNameEn = null,
  studentId = null,
  lineUserId = null,
  lineDisplayName = null,
  linePictureUrl = null,
  source = 'user_setup'
}) {
  const trimmedNationalId = nationalId?.trim();
  if (!trimmedNationalId || !fullName) {
    throw new Error('nationalId และ fullName เป็นข้อมูลที่จำเป็น');
  }

  if (trimmedNationalId.length !== 13 || !/^\d{13}$/.test(trimmedNationalId)) {
    throw new Error('เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก');
  }

  // กำหนด Document ID หลัก: ถ้ามี lineUserId ให้ใช้ lineUserId ถ้าไม่มีให้ใช้ nationalId
  const docId = lineUserId || trimmedNationalId;

  // ตรวจสอบความซ้ำซ้อนของเลขบัตรประชาชนกับ Document อื่น
  const isDuplicate = await checkDuplicateNationalId(trimmedNationalId, docId);
  if (isDuplicate) {
    throw new Error(`เลขประจำตัวประชาชน ${trimmedNationalId} ซ้ำซ้อนกับผู้ใช้อื่นในระบบ`);
  }

  const docRef = doc(db, COLLECTION_NAME, docId);

  const payload = {
    nationalId: trimmedNationalId,
    fullName: fullName.trim(),
    fullNameEn: fullNameEn ? fullNameEn.trim().toUpperCase() : null,
    studentId: studentId ? studentId.trim() : null,
    updatedAt: serverTimestamp()
  };

  if (lineUserId) payload.lineUserId = lineUserId;
  if (lineDisplayName) payload.lineDisplayName = lineDisplayName;
  if (linePictureUrl) payload.linePictureUrl = linePictureUrl;

  const docSnap = await getDoc(docRef);
  if (!docSnap.exists()) {
    payload.createdAt = serverTimestamp();
    payload.source = source;
  }

  await setDoc(docRef, payload, { merge: true });
  return { id: docId, ...payload };
}

/**
 * ผูกบัญชี LINE กับโปรไฟล์นักเรียน (แก้ปัญหา Orphan Doc และเชื่อมข้อมูล)
 * @param {string} nationalId - เลขบัตรประชาชน 13 หลัก
 * @param {object} liffProfile - ข้อมูลจาก LINE LIFF { userId, displayName, pictureUrl }
 * @returns {Promise<object>}
 */
export async function linkStudentLineAccount(nationalId, liffProfile) {
  const trimmedNationalId = nationalId.trim();
  const { userId, displayName, pictureUrl } = liffProfile;

  const batch = writeBatch(db);

  // 1. ค้นหาโปรไฟล์เดิมที่มีอยู่ใน studentProfiles ทั้งหมด
  const profileSnap = await getDocs(
    query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmedNationalId))
  );

  let existingProfile = null;
  const docsToDelete = [];

  profileSnap.forEach(d => {
    const data = { id: d.id, ...d.data() };
    if (data.lineUserId && data.lineUserId !== userId) {
      throw new Error('เลขประจำตัวประชาชนนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว');
    }
    if (!existingProfile) {
      existingProfile = data;
    }
    if (d.id !== userId) {
      docsToDelete.push(d.ref);
    }
  });

  if (existingProfile) {
    const newProfileData = {
      ...existingProfile,
      lineUserId: userId,
      lineDisplayName: displayName || existingProfile.lineDisplayName || null,
      linePictureUrl: pictureUrl || existingProfile.linePictureUrl || null,
      updatedAt: serverTimestamp()
    };

    const newDocRef = doc(db, COLLECTION_NAME, userId);
    batch.set(newDocRef, newProfileData, { merge: true });

    docsToDelete.forEach(ref => {
      batch.delete(ref);
    });

    // Cascade อัปเดต lineUserId ใน registrations ทั้งหมดที่ตรงกับเลขบัตรนี้
    const snapRegs = await getDocs(
      query(collection(db, 'registrations'), where('nationalId', '==', trimmedNationalId))
    );
    snapRegs.forEach(regDoc => {
      batch.update(regDoc.ref, {
        lineUserId: userId,
        updatedAt: serverTimestamp()
      });
    });

    await batch.commit();
    return newProfileData;
  }

  // 2. ถ้าไม่พบใน studentProfiles ให้ค้นหาจาก registrations
  const qReg = query(collection(db, 'registrations'), where('nationalId', '==', trimmedNationalId));
  const regSnapshot = await getDocs(qReg);

  if (regSnapshot.empty) {
    throw new Error('ไม่พบข้อมูลเลขบัตรประชาชนนี้ในระบบ กรุณาติดต่อเจ้าหน้าที่');
  }

  const regData = regSnapshot.docs[0].data();
  const profileData = {
    nationalId: trimmedNationalId,
    fullName: regData.fullName,
    fullNameEn: regData.fullNameEn || null,
    studentId: regData.studentId || null,
    lineUserId: userId,
    lineDisplayName: displayName || null,
    linePictureUrl: pictureUrl || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    source: 'registration_link'
  };

  const newDocRef = doc(db, COLLECTION_NAME, userId);
  batch.set(newDocRef, profileData);

  // ผูก lineUserId ลงใน registrations ทั้งหมด
  regSnapshot.forEach(regDoc => {
    batch.update(regDoc.ref, {
      lineUserId: userId,
      updatedAt: serverTimestamp()
    });
  });

  await batch.commit();
  return profileData;
}

/**
 * ลงทะเบียนโปรไฟล์นักเรียนใหม่ หรือผูกบัญชี LINE กับโปรไฟล์เดิม
 * รองรับนักเรียนใหม่ที่ยังไม่มีชื่อในระบบ ให้สามารถสร้างโปรไฟล์และลงทะเบียนกิจกรรมได้ด้วยตนเอง
 * @param {object} params
 * @param {string} params.nationalId - เลขบัตรประชาชน 13 หลัก
 * @param {string} params.fullName - ชื่อ-สกุล
 * @param {string} [params.fullNameEn] - NAME SURNAME (ENG) ตัวพิมพ์ใหญ่ ไม่มีคำนำหน้า
 * @param {string} [params.studentId] - รหัสนักศึกษา / รหัสผู้สมัคร (ไม่บังคับ)
 * @param {object} params.liffProfile - ข้อมูลจาก LINE LIFF { userId, displayName, pictureUrl }
 * @returns {Promise<object>}
 */
export async function registerOrLinkStudentProfile({
  nationalId,
  fullName,
  fullNameEn = null,
  studentId = null,
  liffProfile
}) {
  if (!nationalId || !fullName || !liffProfile?.userId) {
    throw new Error('กรุณากรอกข้อมูลเลขบัตรประชาชน และชื่อ-นามสกุลให้ครบถ้วน');
  }

  const trimmedNationalId = nationalId.trim();
  const trimmedFullName = fullName.trim();
  const trimmedFullNameEn = fullNameEn ? fullNameEn.trim().toUpperCase() : null;
  const trimmedStudentId = studentId?.trim() || null;
  const { userId, displayName, pictureUrl } = liffProfile;

  if (trimmedNationalId.length !== 13 || !/^\d{13}$/.test(trimmedNationalId)) {
    throw new Error('เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก');
  }

  const batch = writeBatch(db);

  // 1. ค้นหาโปรไฟล์เดิมใน studentProfiles จาก nationalId
  const existingDocsSnap = await getDocs(
    query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmedNationalId))
  );

  let existingProfile = null;
  const docsToDelete = [];

  existingDocsSnap.forEach(d => {
    const dData = { id: d.id, ...d.data() };
    if (dData.lineUserId && dData.lineUserId !== userId) {
      throw new Error('เลขประจำตัวประชาชนนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว หากมีข้อสงสัยกรุณาติดต่อเจ้าหน้าที่');
    }
    if (!existingProfile) {
      existingProfile = dData;
    }
    if (d.id !== userId) {
      docsToDelete.push(d.ref);
    }
  });

  if (existingProfile) {
    const snapRegs = await getDocs(
      query(collection(db, 'registrations'), where('nationalId', '==', trimmedNationalId))
    );

    let adminRegData = null;
    snapRegs.forEach(regDoc => {
      const rData = regDoc.data();
      if (!adminRegData && isAdminManagedRecord(rData)) {
        adminRegData = rData;
      }
    });

    // ยึดข้อมูลเดิมในระบบ (โดยเฉพาะข้อมูลจากแอดมิน) เป็นหลัก เติมเฉพาะช่องที่ว่าง (Admin Data Wins)
    const resolvedFullName = pickNonEmpty(adminRegData?.fullName, existingProfile.fullName, trimmedFullName);
    const resolvedFullNameEn = pickNonEmpty(adminRegData?.fullNameEn, existingProfile.fullNameEn, trimmedFullNameEn);
    const resolvedStudentId = pickNonEmpty(adminRegData?.studentId, existingProfile.studentId, trimmedStudentId);
    const adminManaged = Boolean(isAdminManagedRecord(existingProfile) || Boolean(adminRegData));

    const updatedProfile = {
      ...existingProfile,
      fullName: resolvedFullName,
      fullNameEn: resolvedFullNameEn ? resolvedFullNameEn.toUpperCase() : null,
      studentId: resolvedStudentId || null,
      isAdminManaged: adminManaged,
      lineUserId: userId,
      lineDisplayName: displayName || existingProfile.lineDisplayName || null,
      linePictureUrl: pictureUrl || existingProfile.linePictureUrl || null,
      updatedAt: serverTimestamp()
    };

    const newDocRef = doc(db, COLLECTION_NAME, userId);
    batch.set(newDocRef, updatedProfile, { merge: true });

    docsToDelete.forEach(ref => {
      batch.delete(ref);
    });

    // Cascade ผูก lineUserId โดยห้ามเขียนทับข้อมูลเดิมที่มีอยู่แล้ว (เติมเฉพาะช่องที่ว่าง)
    snapRegs.forEach(regDoc => {
      const rData = regDoc.data();
      const regUpdates = {
        lineUserId: userId,
        updatedAt: serverTimestamp()
      };
      if (!pickNonEmpty(rData.fullName) && resolvedFullName) {
        regUpdates.fullName = resolvedFullName;
      }
      if (!pickNonEmpty(rData.fullNameEn) && resolvedFullNameEn) {
        regUpdates.fullNameEn = resolvedFullNameEn.toUpperCase();
      }
      if (!pickNonEmpty(rData.studentId) && resolvedStudentId) {
        regUpdates.studentId = resolvedStudentId;
      }
      batch.update(regDoc.ref, regUpdates);
    });

    await batch.commit();
    return updatedProfile;
  }

  // 2. ค้นหาจาก registrations (กรณีมีประวัติการลงทะเบียนที่นำเข้าไว้ล่วงหน้า)
  const qReg = query(collection(db, 'registrations'), where('nationalId', '==', trimmedNationalId));
  const regSnapshot = await getDocs(qReg);

  if (!regSnapshot.empty) {
    let regData = regSnapshot.docs[0].data();
    regSnapshot.forEach(d => {
      if (isAdminManagedRecord(d.data())) {
        regData = d.data();
      }
    });

    // ยึดข้อมูลเดิมจากการลงทะเบียนเป็นหลัก เติมเฉพาะช่องที่ว่าง
    const resolvedFullName = pickNonEmpty(regData.fullName, trimmedFullName);
    const resolvedFullNameEn = pickNonEmpty(regData.fullNameEn, trimmedFullNameEn);
    const resolvedStudentId = pickNonEmpty(regData.studentId, trimmedStudentId);

    const profileData = {
      nationalId: trimmedNationalId,
      fullName: resolvedFullName,
      fullNameEn: resolvedFullNameEn ? resolvedFullNameEn.toUpperCase() : null,
      studentId: resolvedStudentId || null,
      isAdminManaged: isAdminManagedRecord(regData),
      lineUserId: userId,
      lineDisplayName: displayName || null,
      linePictureUrl: pictureUrl || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      source: 'registration_link'
    };

    const newDocRef = doc(db, COLLECTION_NAME, userId);
    batch.set(newDocRef, profileData);

    // Cascade ผูก lineUserId ในทุก registration ที่พบ โดยไม่เขียนทับข้อมูลเดิมที่มีอยู่แล้ว
    regSnapshot.forEach(regDoc => {
      const rData = regDoc.data();
      const regUpdates = {
        lineUserId: userId,
        updatedAt: serverTimestamp()
      };
      if (!pickNonEmpty(rData.fullName) && resolvedFullName) {
        regUpdates.fullName = resolvedFullName;
      }
      if (!pickNonEmpty(rData.fullNameEn) && resolvedFullNameEn) {
        regUpdates.fullNameEn = resolvedFullNameEn.toUpperCase();
      }
      if (!pickNonEmpty(rData.studentId) && resolvedStudentId) {
        regUpdates.studentId = resolvedStudentId;
      }
      batch.update(regDoc.ref, regUpdates);
    });

    await batch.commit();
    return profileData;
  }

  // 3. เป็นนักเรียนใหม่ที่ยังไม่มีชื่อในระบบ -> สร้างโปรไฟล์ใหม่ทันที
  const newStudentProfile = {
    nationalId: trimmedNationalId,
    fullName: trimmedFullName,
    fullNameEn: trimmedFullNameEn || null,
    studentId: trimmedStudentId,
    lineUserId: userId,
    lineDisplayName: displayName || null,
    linePictureUrl: pictureUrl || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    source: 'student_self_registration'
  };

  const newDocRef = doc(db, COLLECTION_NAME, userId);
  await setDoc(newDocRef, newStudentProfile);

  return newStudentProfile;
}

/**
 * รีเซ็ตการผูกบัญชี LINE สำหรับนักเรียน (ใช้โดย Admin)
 * @param {string} lineUserId 
 * @param {string} registrantId 
 */
export async function resetStudentLineBinding(lineUserId, registrantId) {
  const batch = writeBatch(db);

  if (lineUserId) {
    const profileRef = doc(db, COLLECTION_NAME, lineUserId);
    batch.delete(profileRef);
  }

  if (registrantId) {
    const regRef = doc(db, 'registrations', registrantId);
    batch.update(regRef, { lineUserId: null });
  }

  await batch.commit();
}

/**
 * ลบข้อมูลนักเรียนและประวัติการผูก LINE
 * @param {string} nationalId 
 * @param {string} lineUserId 
 */
export async function deleteStudentProfile(nationalId, lineUserId) {
  const batch = writeBatch(db);

  if (lineUserId) {
    batch.delete(doc(db, COLLECTION_NAME, lineUserId));
  }

  if (nationalId) {
    const q = query(collection(db, COLLECTION_NAME), where('nationalId', '==', nationalId));
    const snap = await getDocs(q);
    snap.forEach(d => batch.delete(d.ref));
  }

  await batch.commit();
}

/**
 * อัปเดตเลขบัตรประชาชนใหม่ พร้อมทำการ Cascade ไปยังทุก registrations และ profiles ที่เกี่ยวข้อง
 * รองรับทั้งกรณีเด็กเปลี่ยนเอง และ Admin แก้ไขให้
 * @param {object} params
 * @param {string} params.oldNationalId - เลขบัตรประชาชนเดิม (ถ้ามี)
 * @param {string} params.newNationalId - เลขบัตรประชาชนใหม่ 13 หลัก
 * @param {string} [params.lineUserId] - LINE User ID
 * @param {object} [params.profileData] - ข้อมูลโปรไฟล์อื่นๆ ที่ต้องการอัปเดตร่วมด้วย
 */
export async function updateStudentNationalId({
  oldNationalId,
  newNationalId,
  lineUserId = null,
  profileData = {},
  preserveAdminData = false
}) {
  const trimmedNewNat = newNationalId?.trim();
  const trimmedOldNat = oldNationalId?.trim();

  if (!trimmedNewNat || trimmedNewNat.length !== 13 || !/^\d{13}$/.test(trimmedNewNat)) {
    throw new Error('เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก');
  }

  // 1. ตรวจสอบความซ้ำซ้อนกับผู้อื่น (เฉพาะกรณีเลขบัตรเปลี่ยน หรือยังไม่มีเลขบัตรเดิม)
  if (!trimmedOldNat || trimmedOldNat !== trimmedNewNat) {
    const isDuplicate = await checkDuplicateNationalId(trimmedNewNat, {
      excludeDocId: lineUserId || trimmedOldNat,
      currentLineUserId: lineUserId,
      oldNationalId: trimmedOldNat
    });
    if (isDuplicate) {
      throw new Error(`เลขประจำตัวประชาชน ${trimmedNewNat} ซ้ำซ้อนกับผู้ใช้อื่นในระบบ`);
    }
  }

  // ค้นหาเอกสารเดิมทั้งหมดใน studentProfiles ที่มี nationalId ตรงกับ trimmedNewNat
  const docsToDelete = [];
  let mergedBaseData = {};

  const newNatSnap = await getDocs(
    query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmedNewNat))
  );

  newNatSnap.forEach(d => {
    const dData = d.data();
    // ถ้าโปรไฟล์นี้ผูกกับ LINE บัญชีอื่นแล้ว
    if (dData.lineUserId && lineUserId && dData.lineUserId !== lineUserId) {
      throw new Error('เลขประจำตัวประชาชนนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว');
    }
    mergedBaseData = { ...dData, ...mergedBaseData };
    if (lineUserId && d.id !== lineUserId) {
      docsToDelete.push(d.ref);
    }
  });

  // ถ้ามีการเปลี่ยนเลขบัตรประชาชน ให้ค้นหาเอกสารของเลขบัตรเดิมด้วย
  if (trimmedOldNat && trimmedOldNat !== trimmedNewNat) {
    const oldNatSnap = await getDocs(
      query(collection(db, COLLECTION_NAME), where('nationalId', '==', trimmedOldNat))
    );
    oldNatSnap.forEach(d => {
      const dData = d.data();
      mergedBaseData = { ...dData, ...mergedBaseData };
      if (lineUserId && d.id !== lineUserId) {
        docsToDelete.push(d.ref);
      } else if (!lineUserId && d.id !== trimmedNewNat) {
        docsToDelete.push(d.ref);
      }
    });
  }

  const batch = writeBatch(db);

  // 2. กำหนด Target Document ID ใน studentProfiles
  let targetDocId = lineUserId;
  if (!targetDocId) {
    // กรณี Admin แก้ไข และไม่มี lineUserId: ใช้ doc id เดิมถ้ามี หรือใช้ trimmedNewNat
    const firstExisting = newNatSnap.docs[0];
    targetDocId = firstExisting ? firstExisting.id : trimmedNewNat;
  }

  // 3. ค้นหา registrations ทั้งหมดที่เกี่ยวข้องก่อน เพื่อตรวจสอบว่ามีข้อมูลจากแอดมินหรือไม่
  const regDocMap = new Map();

  if (lineUserId) {
    const snapLine = await getDocs(query(collection(db, 'registrations'), where('lineUserId', '==', lineUserId)));
    snapLine.forEach(d => regDocMap.set(d.id, d));
  }

  if (trimmedOldNat) {
    const snapOld = await getDocs(query(collection(db, 'registrations'), where('nationalId', '==', trimmedOldNat)));
    snapOld.forEach(d => regDocMap.set(d.id, d));
  }

  if (trimmedNewNat) {
    const snapNew = await getDocs(query(collection(db, 'registrations'), where('nationalId', '==', trimmedNewNat)));
    snapNew.forEach(d => regDocMap.set(d.id, d));
  }

  let matchedAdminReg = null;
  regDocMap.forEach(docSnap => {
    const dData = docSnap.data();
    if (!matchedAdminReg && isAdminManagedRecord(dData) && dData.nationalId === trimmedNewNat) {
      matchedAdminReg = dData;
    }
  });
  if (!matchedAdminReg) {
    regDocMap.forEach(docSnap => {
      const dData = docSnap.data();
      if (!matchedAdminReg && isAdminManagedRecord(dData)) {
        matchedAdminReg = dData;
      }
    });
  }

  const isTargetAdminManaged = Boolean(isAdminManagedRecord(mergedBaseData) || Boolean(matchedAdminReg));

  const targetDocRef = doc(db, COLLECTION_NAME, targetDocId);

  const safeProfileData = { ...profileData };
  if (preserveAdminData && isTargetAdminManaged) {
    // ห้ามฝั่งเด็กเขียนทับชื่อไทยและรหัสผู้สมัครที่เจ้าหน้าที่กรอกไว้แล้ว (เติมเฉพาะช่องที่ว่าง)
    const adminFullName = pickNonEmpty(matchedAdminReg?.fullName, mergedBaseData.fullName);
    const adminStudentId = pickNonEmpty(matchedAdminReg?.studentId, mergedBaseData.studentId);
    const adminFullNameEn = pickNonEmpty(matchedAdminReg?.fullNameEn, mergedBaseData.fullNameEn);
    if (adminFullName) safeProfileData.fullName = adminFullName;
    if (adminStudentId) safeProfileData.studentId = adminStudentId;
    if (adminFullNameEn) safeProfileData.fullNameEn = adminFullNameEn.toUpperCase();
  }

  const updatedProfile = {
    ...mergedBaseData,
    ...safeProfileData,
    ...(isTargetAdminManaged ? { isAdminManaged: true } : {}),
    nationalId: trimmedNewNat,
    updatedAt: serverTimestamp()
  };
  if (lineUserId) {
    updatedProfile.lineUserId = lineUserId;
  }

  batch.set(targetDocRef, updatedProfile, { merge: true });

  // ลบเอกสารเก่า/orphan docs ที่ซ้ำซ้อนใน studentProfiles ออกทั้งหมด
  docsToDelete.forEach(ref => {
    if (ref.id !== targetDocId) {
      batch.delete(ref);
    }
  });

  // หาก doc ID เดิมเป็นเลขบัตรเก่า และไม่ใช่ targetDocId ให้ลบ doc เก่าออก
  if (trimmedOldNat && trimmedOldNat !== targetDocId) {
    batch.delete(doc(db, COLLECTION_NAME, trimmedOldNat));
  }

  // ทำการอัปเดต nationalId ใหม่และผูก lineUserId ลงในทุก registration ที่พบ
  regDocMap.forEach((docSnap) => {
    const existingReg = docSnap.data();
    const regIsAdmin = isAdminManagedRecord(existingReg);
    const regUpdates = {
      updatedAt: serverTimestamp()
    };

    if (lineUserId) regUpdates.lineUserId = lineUserId;

    if (preserveAdminData && regIsAdmin) {
      // สำหรับกิจกรรมที่แอดมินลงทะเบียนให้: ห้ามเด็กเขียนทับชื่อ, รหัสผู้สมัคร, เลขบัตร ที่มีอยู่แล้ว (เติมเฉพาะช่องที่ว่าง)
      if (!pickNonEmpty(existingReg.fullName) && safeProfileData.fullName) {
        regUpdates.fullName = safeProfileData.fullName;
      }
      if (!pickNonEmpty(existingReg.fullNameEn) && safeProfileData.fullNameEn) {
        regUpdates.fullNameEn = safeProfileData.fullNameEn;
      }
      if (!pickNonEmpty(existingReg.studentId) && safeProfileData.studentId) {
        regUpdates.studentId = safeProfileData.studentId;
      }
    } else {
      regUpdates.nationalId = trimmedNewNat;
      if (safeProfileData.fullName) regUpdates.fullName = safeProfileData.fullName;
      if (safeProfileData.fullNameEn) regUpdates.fullNameEn = safeProfileData.fullNameEn;
      if (safeProfileData.studentId !== undefined) regUpdates.studentId = safeProfileData.studentId;
    }

    batch.update(docSnap.ref, regUpdates);
  });

  await batch.commit();

  return {
    ...updatedProfile,
    nationalId: trimmedNewNat,
    lineUserId: lineUserId || updatedProfile.lineUserId || null
  };
}

