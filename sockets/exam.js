const pool = require('../config/database');
const { getPositiveId, getExamRoom, getExamLockKey } = require('./helpers');

const registerExamSocket = (io, socket, activeLocks) => {
    socket.on('join_exam_rooms', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const user = socket.request.session?.user;
        const role = String(user?.active_role || '').trim().toLowerCase();
        const yearId = getPositiveId(payload?.yearId);
        const requestedRooms = payload?.rooms;
        if (!user?.id_glv || !['glv', 'truong-khoi'].includes(role)
            || !yearId || !Array.isArray(requestedRooms)
            || !requestedRooms.length || requestedRooms.length > 400) {
            respond({ ok: false, error: 'Thông tin phòng điểm kiểm tra không hợp lệ.' });
            return;
        }

        const rooms = requestedRooms.map(item => ({
            classId: getPositiveId(item?.classId),
            examNumber: getPositiveId(item?.examNumber)
        }));
        if (rooms.some(item => !item.classId || !item.examNumber)) {
            respond({ ok: false, error: 'Thông tin phòng điểm kiểm tra không hợp lệ.' });
            return;
        }
        const classIds = [...new Set(rooms.map(item => item.classId))];

        try {
            const { rows: years } = await pool.query(`
                SELECT COALESCE(so_luong_bai_ktra, 0)::int AS exam_count
                FROM CAU_HINH_NAM_HOC
                WHERE id_cau_hinh_nam_hoc = $1
            `, [yearId]);
            if (!years.length || rooms.some(item => item.examNumber > years[0].exam_count)) {
                respond({ ok: false, error: 'Bài kiểm tra không hợp lệ.' });
                return;
            }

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
            const { rows: assignments } = await pool.query(assignmentQuery, [
                user.id_glv, yearId, classIds
            ]);
            const assignedClassIds = new Set(assignments.map(item => Number(item.id_lop)));
            if (classIds.some(classId => !assignedClassIds.has(classId))) {
                respond({ ok: false, error: 'Bạn không được phân công một hoặc nhiều lớp này.' });
                return;
            }

            const roleByRoom = socket.data.examRoomRoles;
            const roomNames = [...new Set(rooms.map(item => (
                getExamRoom(yearId, item.classId, item.examNumber)
            )))];
            await Promise.all(roomNames.map(room => socket.join(room)));
            roomNames.forEach(room => roleByRoom.set(room, role));
            const roomSet = new Set(roomNames);
            const locks = [...activeLocks.values()]
                .filter(lock => roomSet.has(lock.room) && lock.socketId !== socket.id)
                .map(lock => ({ studentId: lock.studentId, classId: lock.classId, examNumber: lock.examNumber, role: lock.role }));
            respond({ ok: true, role, locks });
        } catch (error) {
            console.error('Lỗi xác thực phòng điểm kiểm tra WebSocket:', error);
            respond({ ok: false, error: 'Không thể tham gia đồng bộ điểm kiểm tra lúc này.' });
        }
    });

    socket.on('exam_cell_lock', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const examNumber = getPositiveId(payload?.examNumber);
        const studentId = getPositiveId(payload?.studentId);
        const room = yearId && classId && examNumber
            ? getExamRoom(yearId, classId, examNumber)
            : null;
        const role = room && socket.data.examRoomRoles.get(room);
        const sessionRole = String(socket.request.session?.user?.active_role || '').trim().toLowerCase();
        if (!room || !studentId || !role || role !== sessionRole || !socket.rooms.has(room)) {
            respond({ ok: false, error: 'Không có quyền khóa ô điểm này.' });
            return;
        }

        const lockKey = getExamLockKey(room, studentId);
        const existingLock = activeLocks.get(lockKey);
        if (existingLock) {
            respond(existingLock.socketId === socket.id
                ? { ok: true, role }
                : { ok: false, ownerRole: existingLock.role });
            return;
        }

        const lock = { room, classId, examNumber, studentId: String(studentId), role, socketId: socket.id };
        activeLocks.set(lockKey, lock);
        try {
            const { rows } = await pool.query(`
                SELECT 1
                FROM PHAN_LOP
                WHERE id_tn = $1
                  AND id_lop = $2
                  AND id_cau_hinh_nam_hoc = $3
                  AND trang_thai = 'Đang học'
                LIMIT 1
            `, [studentId, classId, yearId]);
            if (!rows.length || activeLocks.get(lockKey)?.socketId !== socket.id) {
                if (activeLocks.get(lockKey)?.socketId === socket.id) activeLocks.delete(lockKey);
                io.to(room).emit('exam_cell_unlocked', {
                    studentId: String(studentId), classId, examNumber
                });
                respond({ ok: false, error: 'Thiếu nhi không thuộc lớp trong niên khóa này.' });
                return;
            }

            socket.to(room).emit('exam_cell_locked', {
                studentId: String(studentId), classId, examNumber, role
            });
            respond({ ok: true, role });
        } catch (error) {
            if (activeLocks.get(lockKey)?.socketId === socket.id) activeLocks.delete(lockKey);
            io.to(room).emit('exam_cell_unlocked', {
                studentId: String(studentId), classId, examNumber
            });
            console.error('Lỗi khóa ô điểm WebSocket:', error);
            respond({ ok: false, error: 'Không thể khóa ô điểm lúc này.' });
        }
    });

    socket.on('exam_cell_unlock', (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const examNumber = getPositiveId(payload?.examNumber);
        const studentId = getPositiveId(payload?.studentId);
        const room = yearId && classId && examNumber
            ? getExamRoom(yearId, classId, examNumber)
            : null;
        const lockKey = room && studentId ? getExamLockKey(room, studentId) : null;
        if (!room || !lockKey || !socket.data.examRoomRoles.has(room) || !socket.rooms.has(room)) {
            respond({ ok: false });
            return;
        }

        const lock = activeLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeLocks.delete(lockKey);
            io.to(room).emit('exam_cell_unlocked', {
                studentId: String(studentId), classId, examNumber
            });
        }
        respond({ ok: true });
    });

    return () => {
        for (const [lockKey, lock] of activeLocks) {
            if (lock.socketId === socket.id) {
                activeLocks.delete(lockKey);
                socket.to(lock.room).emit('exam_cell_unlocked', {
                    studentId: lock.studentId,
                    classId: lock.classId,
                    examNumber: lock.examNumber
                });
            }
        }
    };
};

module.exports = registerExamSocket;
