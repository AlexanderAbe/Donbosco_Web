const pool = require('../config/database');
const { getPositiveId, getDisciplineRoom, getDisciplineLockKey } = require('./helpers');

const registerDisciplineSocket = (io, socket, activeLocks) => {
    socket.on('join_discipline_rooms', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const user = socket.request.session?.user;
        const role = String(user?.active_role || '').trim().toLowerCase();
        const yearId = getPositiveId(payload?.yearId);
        const requestedRooms = payload?.rooms;
        if (!user?.id_glv || !['glv', 'truong-khoi'].includes(role)
            || !yearId || !Array.isArray(requestedRooms)
            || !requestedRooms.length || requestedRooms.length > 400) {
            respond({ ok: false, error: 'Thông tin phòng điểm kỷ luật không hợp lệ.' });
            return;
        }

        const rooms = requestedRooms.map(item => ({
            classId: getPositiveId(item?.classId),
            month: getPositiveId(item?.month)
        }));
        if (rooms.some(item => !item.classId || !item.month || item.month > 12)) {
            respond({ ok: false, error: 'Thông tin phòng điểm kỷ luật không hợp lệ.' });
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
            const { rows: assignments } = await pool.query(assignmentQuery, [
                user.id_glv, yearId, classIds
            ]);
            const assignedClassIds = new Set(assignments.map(item => Number(item.id_lop)));
            if (classIds.some(classId => !assignedClassIds.has(classId))) {
                respond({ ok: false, error: 'Bạn không được phân công một hoặc nhiều lớp này.' });
                return;
            }

            const roomNames = [...new Set(rooms.map(item => (
                getDisciplineRoom(yearId, item.classId, item.month)
            )))];
            await Promise.all(roomNames.map(room => socket.join(room)));
            roomNames.forEach(room => socket.data.disciplineRoomRoles.set(room, role));
            const roomSet = new Set(roomNames);
            const locks = [...activeLocks.values()]
                .filter(lock => roomSet.has(lock.room) && lock.socketId !== socket.id)
                .map(lock => ({
                    studentId: lock.studentId,
                    classId: lock.classId,
                    month: lock.month,
                    role: lock.role
                }));
            respond({ ok: true, role, locks });
        } catch (error) {
            console.error('Lỗi xác thực phòng điểm kỷ luật WebSocket:', error);
            respond({ ok: false, error: 'Không thể tham gia đồng bộ điểm kỷ luật lúc này.' });
        }
    });

    socket.on('discipline_cell_lock', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const month = getPositiveId(payload?.month);
        const studentId = getPositiveId(payload?.studentId);
        const room = yearId && classId && month && month <= 12
            ? getDisciplineRoom(yearId, classId, month)
            : null;
        const role = room && socket.data.disciplineRoomRoles.get(room);
        const sessionRole = String(socket.request.session?.user?.active_role || '').trim().toLowerCase();
        if (!room || !studentId || !role || role !== sessionRole || !socket.rooms.has(room)) {
            respond({ ok: false, error: 'Không có quyền khóa ô điểm kỷ luật này.' });
            return;
        }

        const lockKey = getDisciplineLockKey(room, studentId);
        const existingLock = activeLocks.get(lockKey);
        if (existingLock) {
            respond(existingLock.socketId === socket.id
                ? { ok: true, role }
                : { ok: false, ownerRole: existingLock.role });
            return;
        }

        activeLocks.set(lockKey, {
            room, yearId, classId, month, studentId: String(studentId), role, socketId: socket.id
        });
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
                io.to(room).emit('discipline_cell_unlocked', {
                    yearId, studentId: String(studentId), classId, month
                });
                respond({ ok: false, error: 'Thiếu nhi không thuộc lớp trong niên khóa này.' });
                return;
            }

            socket.to(room).emit('discipline_cell_locked', {
                yearId, studentId: String(studentId), classId, month, role
            });
            respond({ ok: true, role });
        } catch (error) {
            if (activeLocks.get(lockKey)?.socketId === socket.id) {
                activeLocks.delete(lockKey);
            }
            io.to(room).emit('discipline_cell_unlocked', {
                yearId, studentId: String(studentId), classId, month
            });
            console.error('Lỗi khóa ô điểm kỷ luật WebSocket:', error);
            respond({ ok: false, error: 'Không thể khóa ô điểm kỷ luật lúc này.' });
        }
    });

    socket.on('discipline_cell_unlock', (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const yearId = getPositiveId(payload?.yearId);
        const classId = getPositiveId(payload?.classId);
        const month = getPositiveId(payload?.month);
        const studentId = getPositiveId(payload?.studentId);
        const room = yearId && classId && month && month <= 12
            ? getDisciplineRoom(yearId, classId, month)
            : null;
        const lockKey = room && studentId ? getDisciplineLockKey(room, studentId) : null;
        if (!room || !lockKey || !socket.data.disciplineRoomRoles.has(room) || !socket.rooms.has(room)) {
            respond({ ok: false });
            return;
        }

        const lock = activeLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeLocks.delete(lockKey);
            io.to(room).emit('discipline_cell_unlocked', {
                yearId, studentId: String(studentId), classId, month
            });
        }
        respond({ ok: true });
    });

    return () => {
        for (const [lockKey, lock] of activeLocks) {
            if (lock.socketId === socket.id) {
                activeLocks.delete(lockKey);
                socket.to(lock.room).emit('discipline_cell_unlocked', {
                    yearId: lock.yearId,
                    studentId: lock.studentId,
                    classId: lock.classId,
                    month: lock.month
                });
            }
        }
    };
};

module.exports = registerDisciplineSocket;
