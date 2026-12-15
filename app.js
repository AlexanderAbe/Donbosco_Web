const express = require('express');
const http = require('http'); // 1. Thêm module http
const { Server } = require('socket.io'); // 2. Thêm socket.io
const expressLayouts = require('express-ejs-layouts');
const path = require('path');
require('dotenv').config();
const pool = require('./config/database');

// Import Session và Middleware từ thư mục riêng
const sessionMiddleware = require('./config/session');
const flashMiddleware = require('./src/middlewares/flash-middleware');

const app = express();
const server = http.createServer(app); // 3. Tạo http server từ express
const io = new Server(server); // 4. Khởi tạo socket.io gắn vào server

const PORT = process.env.PORT || 3000;
const activeExamLocks = new Map();
const activeDisciplineLocks = new Map();
const activeAttendanceLocks = new Map();

const getPositiveId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getExamRoom = (yearId, classId, examNumber) => `exam_${yearId}_${classId}_${examNumber}`;
const getExamLockKey = (room, studentId) => `${room}:${studentId}`;
const getDisciplineRoom = (yearId, classId, month) => `discipline_${yearId}_${classId}_${month}`;
const getDisciplineLockKey = (room, studentId) => `${room}:${studentId}`;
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

app.set('trust proxy', 1);

// Lưu `io` vào app để các controller/routes có thể gọi sử dụng (ví dụ: phát sự kiện cập nhật điểm)
app.set('io', io);

// Cấu hình cơ bản
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use('/vendor/html5-qrcode', express.static(path.join(__dirname, 'node_modules', 'html5-qrcode')));
app.use(express.static(path.join(__dirname, 'public')));

// Sử dụng Session và Flash Middleware
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);
app.use(flashMiddleware);

// View Engine & Layouts
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'src', 'views'));
app.use(expressLayouts);
app.set('layout', 'layouts/glv-layout');

// --- 5. LẮNG NGHE KẾT NỐI WEBSOCKET ---
io.on('connection', (socket) => {
    console.log('Một client đã kết nối, ID:', socket.id);
    socket.data.examRoomRoles = new Map();
    socket.data.disciplineRoomRoles = new Map();
    socket.data.attendanceRoomRoles = new Map();

    // Lắng nghe sự kiện client join vào phòng học/tháng cụ thể
    socket.on('join_room', (roomName) => {
        if (typeof roomName !== 'string' || roomName.startsWith('exam_')
            || roomName.startsWith('discipline_')) return;
        socket.join(roomName);
        console.log(`Socket ${socket.id} đã vào phòng: ${roomName}`);
    });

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
            const locks = [...activeExamLocks.values()]
                .filter(lock => roomSet.has(lock.room) && lock.socketId !== socket.id)
                .map(lock => ({ studentId: lock.studentId, classId: lock.classId, examNumber: lock.examNumber, role: lock.role }));
            respond({ ok: true, role, locks });
        } catch (error) {
            console.error('Lỗi xác thực phòng điểm kiểm tra WebSocket:', error);
            respond({ ok: false, error: 'Không thể tham gia đồng bộ điểm kiểm tra lúc này.' });
        }
    });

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
            const locks = [...activeDisciplineLocks.values()]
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
            const locks = [...activeAttendanceLocks.values()]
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
        const existingLock = activeAttendanceLocks.get(lockKey);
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
        activeAttendanceLocks.set(lockKey, lock);
        try {
            const { rows } = await pool.query(`
                SELECT 1
                FROM PHAN_LOP
                WHERE id_tn = $1
                  AND id_lop = $2
                  AND id_cau_hinh_nam_hoc = $3
                LIMIT 1
            `, [studentId, classId, yearId]);
            if (!rows.length || activeAttendanceLocks.get(lockKey)?.socketId !== socket.id) {
                if (activeAttendanceLocks.get(lockKey)?.socketId === socket.id) {
                    activeAttendanceLocks.delete(lockKey);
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
            if (activeAttendanceLocks.get(lockKey)?.socketId === socket.id) {
                activeAttendanceLocks.delete(lockKey);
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

        const lock = activeAttendanceLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeAttendanceLocks.delete(lockKey);
            io.to(room).emit('attendance_cell_unlocked', {
                yearId, studentId: String(studentId), classId, attendanceDate, sessionType
            });
        }
        respond({ ok: true });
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
        const existingLock = activeDisciplineLocks.get(lockKey);
        if (existingLock) {
            respond(existingLock.socketId === socket.id
                ? { ok: true, role }
                : { ok: false, ownerRole: existingLock.role });
            return;
        }

        activeDisciplineLocks.set(lockKey, {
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
            if (!rows.length || activeDisciplineLocks.get(lockKey)?.socketId !== socket.id) {
                if (activeDisciplineLocks.get(lockKey)?.socketId === socket.id) {
                    activeDisciplineLocks.delete(lockKey);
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
            if (activeDisciplineLocks.get(lockKey)?.socketId === socket.id) {
                activeDisciplineLocks.delete(lockKey);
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

        const lock = activeDisciplineLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeDisciplineLocks.delete(lockKey);
            io.to(room).emit('discipline_cell_unlocked', {
                yearId, studentId: String(studentId), classId, month
            });
        }
        respond({ ok: true });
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
        const existingLock = activeExamLocks.get(lockKey);
        if (existingLock) {
            respond(existingLock.socketId === socket.id
                ? { ok: true, role }
                : { ok: false, ownerRole: existingLock.role });
            return;
        }

        const lock = { room, classId, examNumber, studentId: String(studentId), role, socketId: socket.id };
        activeExamLocks.set(lockKey, lock);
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
            if (!rows.length || activeExamLocks.get(lockKey)?.socketId !== socket.id) {
                if (activeExamLocks.get(lockKey)?.socketId === socket.id) activeExamLocks.delete(lockKey);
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
            if (activeExamLocks.get(lockKey)?.socketId === socket.id) activeExamLocks.delete(lockKey);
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

        const lock = activeExamLocks.get(lockKey);
        if (lock?.socketId === socket.id) {
            activeExamLocks.delete(lockKey);
            io.to(room).emit('exam_cell_unlocked', {
                studentId: String(studentId), classId, examNumber
            });
        }
        respond({ ok: true });
    });

    socket.on('join_hoc_phi_room', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const user = socket.request.session?.user;
        const yearId = Number(payload?.yearId);
        const classId = Number(payload?.classId);
        if (
            !user?.id_glv
            || user.active_role !== 'glv'
            || !Number.isInteger(yearId)
            || yearId <= 0
            || !Number.isInteger(classId)
            || classId <= 0
        ) {
            respond({ ok: false, error: 'Không có quyền tham gia đồng bộ học phí.' });
            return;
        }

        try {
            const { rows } = await pool.query(`
                SELECT 1
                FROM PHAN_CONG_GLV
                WHERE id_glv = $1
                  AND id_lop = $2
                  AND id_cau_hinh_nam_hoc = $3
                LIMIT 1
            `, [user.id_glv, classId, yearId]);
            if (!rows.length) {
                respond({ ok: false, error: 'Bạn không được phân công lớp này trong niên khóa đã chọn.' });
                return;
            }

            await socket.join(`hoc_phi_${yearId}_${classId}`);
            respond({ ok: true });
        } catch (error) {
            console.error('Lỗi xác thực phòng đồng bộ học phí:', error);
            respond({ ok: false, error: 'Không thể tham gia đồng bộ học phí lúc này.' });
        }
    });

    // (Giữ lại phòng cũ nếu các tính năng khác của bạn đang dùng)
    socket.on('join_class', (classId) => {
        socket.join(`class_${classId}`);
        console.log(`Socket ${socket.id} đã vào phòng: class_${classId}`);
    });

    socket.on('disconnecting', () => {
        for (const [lockKey, lock] of activeExamLocks) {
            if (lock.socketId === socket.id) {
                activeExamLocks.delete(lockKey);
                socket.to(lock.room).emit('exam_cell_unlocked', {
                    studentId: lock.studentId,
                    classId: lock.classId,
                    examNumber: lock.examNumber
                });
            }
        }
        for (const [lockKey, lock] of activeDisciplineLocks) {
            if (lock.socketId === socket.id) {
                activeDisciplineLocks.delete(lockKey);
                socket.to(lock.room).emit('discipline_cell_unlocked', {
                    yearId: lock.yearId,
                    studentId: lock.studentId,
                    classId: lock.classId,
                    month: lock.month
                });
            }
        }
        for (const [lockKey, lock] of activeAttendanceLocks) {
            if (lock.socketId === socket.id) {
                activeAttendanceLocks.delete(lockKey);
                socket.to(lock.room).emit('attendance_cell_unlocked', {
                    yearId: lock.yearId,
                    studentId: lock.studentId,
                    classId: lock.classId,
                    attendanceDate: lock.attendanceDate,
                    sessionType: lock.sessionType
                });
            }
        }
    });

    socket.on('disconnect', () => {
        console.log('Client đã ngắt kết nối:', socket.id);
    });
});

// Routes
app.use('/auth', require('./src/routes/auth-route'));
app.use('/admin', require('./src/routes/admin-route'));
app.use('/bdh', require('./src/routes/bdh-route'));
app.use('/truong-khoi', require('./src/routes/truong-khoi-route'));
app.use('/ca-doan', require('./src/routes/ca-doan-route'));
app.use('/glv', require('./src/routes/glv-route'));

// Route Sitemap.xml cho SEO Google
app.get('/sitemap.xml', (req, res) => {
    try {
        const urls = [
            { loc: 'https://thieunhitanthaison.com/', priority: '1.0' },
            { loc: 'https://thieunhitanthaison.com/auth/login', priority: '0.8' },
            { loc: 'https://thieunhitanthaison.com/auth/forgot-password', priority: '0.5' }
        ];

        let xml = '<?xml version="1.0" encoding="UTF-8"?>';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
        
        urls.forEach(item => {
            xml += '<url>';
            xml += `<loc>${item.loc}</loc>`;
            xml += `<priority>${item.priority}</priority>`;
            xml += '</url>';
        });
        
        xml += '</urlset>';

        res.header('Content-Type', 'application/xml');
        res.send(xml);
    } catch (err) {
        res.status(500).end();
    }
});

// Trang chủ chuyển hướng về đăng nhập
app.get('/', (req, res) => {
    res.redirect(301, '/auth/login');
});

// --- 6. QUAN TRỌNG: Dùng server.listen thay vì app.listen ---
server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT} (PID: ${process.pid})`);
});