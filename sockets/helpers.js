const getPositiveId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getExamRoom = (yearId, classId, examNumber) => `exam_${yearId}_${classId}_${examNumber}`;
const getExamLockKey = (room, studentId) => `${room}:${studentId}`;
const getDisciplineRoom = (yearId, classId, month) => `discipline_${yearId}_${classId}_${month}`;
const getDisciplineLockKey = (room, studentId) => `${room}:${studentId}`;
const getNoteRoom = (yearId, classId, month) => `note_${yearId}_${classId}_${month}`;
const getNoteLockKey = (room, studentId) => `${room}:${studentId}`;
const getAttendanceRoom = (yearId, classId, attendanceDate, sessionType) =>
    `attendance_${yearId}_${classId}_${attendanceDate}_${encodeURIComponent(sessionType)}`;
const getAttendanceLockKey = (room, studentId) => `${room}:${studentId}`;
const isValidAttendanceSession = (value, sessionType) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
        || date.getUTCDate() !== day) return false;
    return ['Lễ Thứ 3', 'Lễ Thứ 5', 'Lễ Chúa Nhật', 'Học Giáo Lý'].includes(sessionType);
};

module.exports = {
    getPositiveId,
    getExamRoom,
    getExamLockKey,
    getDisciplineRoom,
    getDisciplineLockKey,
    getNoteRoom,
    getNoteLockKey,
    getAttendanceRoom,
    getAttendanceLockKey,
    isValidAttendanceSession
};
