const pool = require('../config/database');
const { getPositiveId, getAttendanceRoom, getAttendanceLockKey, isValidAttendanceSession } = require('./helpers');

const registerAttendanceSocket = (io, socket, activeLocks) => {
    socket.on('join_attendance_rooms', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const user = socket.request.session?.user;
        const role = String(user?.active_role || '').trim().toLowerCase();
        const yearId = getPositiveId(payload?.yearId);
        const requestedRooms = payload?.rooms;
        if (!user?.id_glv || !['glv', 'truong-khoi'].includes(role)
            || !yearId || !Array.isArray(requestedRooms)
            || !requestedRooms.length || requestedRooms.length > 2000) {
            respond({ ok: false, error: 'Thông tin phòng điểm danh không hợp lệ.' });
            return;
        }

        const rooms = requestedRooms.map(item => ({
            classId: getPositiveId(item?.classId),
            attendanceDate: String(item?.attendanceDate || ''),
            sessionType: item?.sessionType
        }));
        if (rooms.some(item => !item.classId
            || !isValidAttendanceSession(item.attendanceDate, item.sessionType))) {
            respond({ ok: false, error: 'Thông tin phòng điểm danh không hợp lệ.' });
            return;
        }
        const classIds = [...new Set(rooms.map(item => item.classId))];

        try {
            const assignmentQuery = role === 'glv'
                ? `
                    SELECT id_lop
                    FROM PHAN_CONG_GLV
                    WHERE id_glv = $1
                      AND id_cau_hinh_nam_hoc = $2
                      AND id_lop = ANY($3::int[])
                `
                : `
                    SELECT l.id_lop
                    FROM PHAN_CONG_TRUONG_KHOI tk
                    JOIN LOP_HOC l
                      ON l.id_khoi = tk.id_khoi
                     AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
                    WHERE tk.id_glv = $1
                      AND tk.id_cau_hinh_nam_hoc = $2
                      AND l.id_lop = ANY($3::int[])
                `;
            const { rows: assignments } = await pool.query(
                assignmentQuery,
                [user.id_glv, yearId, classIds]
            );
            const assignedClassIds = new Set(assignments.map(item => Number(item.id_lop)));
            if (classIds.some(classId => !assignedClassIds.has(classId))) {
                respond({ ok: false, error: 'Bạn không được phân công một hoặc nhiều lớp này.' });
                return;
            }

            const roomNames = [...new Set(rooms.map(item => getAttendanceRoom(
                yearId, item.classId, item.attendanceDate, item.sessionType
            )))];
            await Promise.all(roomNames.map(room => socket.join(room)));
            socket.data.attendanceRoomRoles.clear();
            roomNames.forEach(room => socket.data.attendanceRoomRoles.set(room, role));
            const roomSet = new Set(roomNames);
            const locks = [...activeLocks.values()]
                .filter(lock => roomSet.has(lock.room) && lock.socketId !== socket.id)
                .map(lock => ({
                    studentId: lock.studentId,
                    classId: lock.classId,
                    attendanceDate: lock.attendanceDate,
                    sessionType: lock.sessionType,
                    role: lock.role
                }));
            respond({ ok: true, role, locks });
        } catch (error) {
            console.error('Lỗi xác thực phòng điểm danh WebSocket:', error);
            respond({ ok: false, error: 'Không thể tham gia đồng bộ điểm danh lúc này.' });
        }
    });

    socket.on('attendance_cell_lock', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const studentId = getPositiveId(payload?.studentId);
        const attendanceDate = String(payload?.attendanceDate || '');
        const sessionType = payload?.sessionType;
        const room = yearId && classId
            && isValidAttendanceSession(attendanceDate, sessionType)
            ? getAttendanceRoom(yearId, classId, attendanceDate, sessionType)
            : null;
        const role = room && socket.data.attendanceRoomRoles.get(room);
        const sessionRole = String(socket.request.session?.user?.active_role || '').trim().toLowerCase();
        if (!room || !studentId || !role || role !== sessionRole || !socket.rooms.has(room)) {
            respond({ ok: false, error: 'Không có quyền khóa ô điểm danh này.' });
            return;
        }

        const lockKey = getAttendanceLockKey(room, studentId);
        const existingLock = activeLocks.get(lockKey);
        if (existingLock) {
            respond(existingLock.socketId === socket.id
                ? { ok: true, role }
                : { ok: false, ownerRole: existingLock.role });
            return;
        }

        const lock = {
            room, yearId, classId, studentId: String(studentId),
            attendanceDate, sessionType, role, socketId: socket.id
        };
        activeLocks.set(lockKey, lock);
        try {
            const { rows } = await pool.query(`
                SELECT 1
                FROM PHAN_LOP
                WHERE id_tn = $1
                  AND id_lop = $2
                  AND id_cau_hinh_nam_hoc = $3
                LIMIT 1
            `, [studentId, classId, yearId]);
            if (!rows.length || activeLocks.get(lockKey)?.socketId !== socket.id) {
                if (activeLocks.get(lockKey)?.socketId === socket.id) {
                    activeLocks.delete(lockKey);
                }
                io.to(room).emit('attendance_cell_unlocked', {
                    yearId, studentId: String(studentId), classId, attendanceDate, sessionType
                });
                respond({ ok: false, error: 'Thiếu nhi không thuộc lớp trong niên khóa này.' });
                return;
            }

            socket.to(room).emit('attendance_cell_locked', {
                yearId, studentId: String(studentId), classId, attendanceDate, sessionType, role
            });
            respond({ ok: true, role });
        } catch (error) {
            if (activeLocks.get(lockKey)?.socketId === socket.id) {
                activeLocks.delete(lockKey);
            }
            io.to(room).emit('attendance_cell_unlocked', {
                yearId, studentId: String(studentId), classId, attendanceDate, sessionType
            });
            console.error('Lỗi khóa ô điểm danh WebSocket:', error);
            respond({ ok: false, error: 'Không thể khóa ô điểm danh lúc này.' });
        }
    });

    socket.on('attendance_cell_unlock', (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const studentId = getPositiveId(payload?.studentId);
        const attendanceDate = String(payload?.attendanceDate || '');
        const sessionType = payload?.sessionType;
        const room = yearId && classId
            && isValidAttendanceSession(attendanceDate, sessionType)
            ? getAttendanceRoom(yearId, classId, attendanceDate, sessionType)
            : null;
        const lockKey = room && studentId ? getAttendanceLockKey(room, studentId) : null;
        if (!room || !lockKey || !socket.data.attendanceRoomRoles.has(room) || !socket.rooms.has(room)) {
            respond({ ok: false });
            return;
        }

        const lock = activeLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeLocks.delete(lockKey);
            io.to(room).emit('attendance_cell_unlocked', {
                yearId, studentId: String(studentId), classId, attendanceDate, sessionType
            });
        }
        respond({ ok: true });
    });

    return () => {
        for (const [lockKey, lock] of activeLocks) {
            if (lock.socketId === socket.id) {
                activeLocks.delete(lockKey);
                socket.to(lock.room).emit('attendance_cell_unlocked', {
                    yearId: lock.yearId,
                    studentId: lock.studentId,
                    classId: lock.classId,
                    attendanceDate: lock.attendanceDate,
                    sessionType: lock.sessionType
                });
            }
        }
    };
};

module.exports = registerAttendanceSocket;
