const pool = require('../config/database');

const registerRoomHandlers = socket => {
    socket.on('join_room', (roomName) => {
        if (typeof roomName !== 'string' || roomName.startsWith('exam_')
            || roomName.startsWith('discipline_') || roomName.startsWith('note_')) return;
        socket.join(roomName);
        console.log(`Socket ${socket.id} đã vào phòng: ${roomName}`);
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
};

module.exports = registerRoomHandlers;
