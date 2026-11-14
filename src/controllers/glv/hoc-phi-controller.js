const BaseGlvModel = require('../../models/glv/base-glv-model');
const HocPhiModel = require('../../models/glv/hoc-phi-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { logAction } = require('../../utils/logger');
const XLSX = require('xlsx');

const getPositiveId = value => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const HocPhiController = {
    async getHocPhi(req, res) {
        try {
            const idGlv = req.session.user.id_glv;
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const classes = selectedYearId
                ? await HocPhiModel.getClassTuition(idGlv, selectedYearId)
                : [];

            return res.render('glv/hoc-phi', {
                title: 'Học phí',
                selectedYearId,
                academicYear: selectedYear?.nien_khoa || '',
                classes
            });
        } catch (error) {
            console.error('Lỗi tải thông tin học phí GLV:', error);
            return res.status(500).send('Lỗi server khi tải thông tin học phí.');
        }
    },

    async getStudentHistory(req, res) {
        const yearId = getPositiveId(req.query.yearId);
        const idTn = getPositiveId(req.params.id);
        if (!yearId || !idTn) {
            return res.status(400).json({ error: 'Thông tin thiếu nhi hoặc niên khóa không hợp lệ.' });
        }

        try {
            const details = await HocPhiModel.getStudentHistory(
                req.session.user.id_glv,
                yearId,
                idTn
            );
            if (!details) {
                return res.status(404).json({ error: 'Không tìm thấy thiếu nhi trong lớp được phân công.' });
            }
            return res.json(details);
        } catch (error) {
            console.error('Lỗi tải lịch sử học phí GLV:', error);
            return res.status(500).json({ error: 'Không thể tải lịch sử học phí.' });
        }
    },

    async recordPayment(req, res) {
        const yearId = getPositiveId(req.body.yearId);
        const idTn = getPositiveId(req.params.id);
        const amount = Number(req.body.amount);
        const method = req.body.method;
        const note = String(req.body.note || '').trim();

        if (
            !yearId
            || !idTn
            || !Number.isFinite(amount)
            || amount <= 0
            || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-8
            || !['Tiền mặt', 'Chuyển khoản'].includes(method)
        ) {
            return res.status(400).json({ error: 'Thông tin thu học phí không hợp lệ.' });
        }

        try {
            const payment = await HocPhiModel.recordPayment({
                idGlv: req.session.user.id_glv,
                idTk: req.session.user.id_tk,
                yearId,
                idTn,
                amount,
                method,
                note
            });
            const classes = await HocPhiModel.getClassTuition(req.session.user.id_glv, yearId);
            const classItem = classes.find(item => item.students.some(student => student.id_tn === idTn));
            const student = classItem?.students.find(item => item.id_tn === idTn);
            if (!student) {
                throw new Error('Không thể tải lại thông tin học phí sau khi ghi nhận thu.');
            }
            await logAction(req, `Thu học phí ${amount}đ cho thiếu nhi ID ${idTn} (phiếu ${payment.id_lan_thu})`, 'Thành công');
            req.app.get('io')
                ?.to(`hoc_phi_${yearId}_${classItem.id_lop}`)
                .emit('tuition_payment_updated', {
                    yearId,
                    classId: classItem.id_lop,
                    student,
                    summary: classItem.summary
                });
            return res.status(201).json({
                paymentId: payment.id_lan_thu,
                student,
                summary: classItem.summary
            });
        } catch (error) {
            console.error('Lỗi ghi nhận thu học phí GLV:', error);
            const status = error.code === 'FORBIDDEN' ? 403
                : error.code === 'OVERPAYMENT' || error.code === 'ALREADY_PAID' ? 409
                    : 500;
            return res.status(status).json({
                error: status === 500
                    ? 'Không thể ghi nhận khoản thu học phí.'
                    : error.message
            });
        }
    },

    async cancelPayment(req, res) {
        const yearId = getPositiveId(req.body.yearId);
        const idTn = getPositiveId(req.params.id);
        const paymentId = getPositiveId(req.params.paymentId);
        const reason = String(req.body.reason || '').trim();

        if (!yearId || !idTn || !paymentId || !reason || reason.length > 1000) {
            return res.status(400).json({ error: 'Niên khóa, thiếu nhi, khoản thu hoặc lý do hủy không hợp lệ.' });
        }

        try {
            await HocPhiModel.cancelPayment({
                idGlv: req.session.user.id_glv,
                idTk: req.session.user.id_tk,
                yearId,
                idTn,
                paymentId,
                reason
            });

            const classes = await HocPhiModel.getClassTuition(req.session.user.id_glv, yearId);
            const classItem = classes.find(item => item.students.some(student => student.id_tn === idTn));
            const student = classItem?.students.find(item => item.id_tn === idTn);
            if (!student) {
                throw new Error('Không thể tải lại thông tin học phí sau khi hủy khoản thu.');
            }

            await logAction(req, `Hủy khoản thu học phí ID ${paymentId} của thiếu nhi ID ${idTn}: ${reason}`, 'Thành công');
            req.app.get('io')
                ?.to(`hoc_phi_${yearId}_${classItem.id_lop}`)
                .emit('tuition_payment_updated', {
                    yearId,
                    classId: classItem.id_lop,
                    student,
                    summary: classItem.summary
                });

            return res.json({ paymentId, student, summary: classItem.summary });
        } catch (error) {
            console.error('Lỗi hủy khoản thu học phí GLV:', error);
            const status = error.code === 'FORBIDDEN' ? 403
                : error.code === 'NOT_FOUND' ? 404
                    : error.code === 'ALREADY_CANCELLED' ? 409
                        : 500;
            return res.status(status).json({
                error: status === 500
                    ? 'Không thể hủy khoản thu học phí.'
                    : error.message
            });
        }
    },

    async exportClass(req, res) {
        const yearId = getPositiveId(req.query.yearId);
        const classId = getPositiveId(req.query.classId);
        if (!yearId || !classId) {
            return res.status(400).send('Niên khóa hoặc lớp không hợp lệ.');
        }

        try {
            const classes = await HocPhiModel.getClassTuition(req.session.user.id_glv, yearId);
            const classItem = classes.find(item => item.id_lop === classId);
            if (!classItem) return res.status(404).send('Không tìm thấy lớp được phân công.');

            const rows = classItem.students.map(student => ({
                'Thiếu nhi': student.ten_thieu_nhi,
                'Mã số': student.mstn || '',
                'Phải đóng': student.hasFee ? Number(student.so_tien_can_dong) : Number(classItem.muc_hoc_phi) || 0,
                'Miễn giảm': student.hasFee ? Number(student.so_tien_mien_giam) : 0,
                'Đã thu': student.hasFee ? Number(student.tong_da_thu) : 0,
                'Còn thiếu': student.hasFee ? Number(student.so_tien_con_thieu) : Number(classItem.muc_hoc_phi) || 0,
                'Trạng thái': student.trang_thai_hoc_phi
            }));
            const worksheet = XLSX.utils.json_to_sheet(rows);
            worksheet['!cols'] = [
                { wch: 30 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
                { wch: 18 }, { wch: 18 }, { wch: 22 }
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'Học phí');

            const filename = `hoc-phi-${classItem.ten_lop}-${classItem.nien_khoa}`
                .replace(/[^A-Za-z0-9-]+/g, '-')
                .replace(/^-|-$/g, '');
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
            return res.send(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
        } catch (error) {
            console.error('Lỗi xuất Excel học phí GLV:', error);
            return res.status(500).send('Không thể xuất danh sách học phí.');
        }
    }
};

module.exports = HocPhiController;
