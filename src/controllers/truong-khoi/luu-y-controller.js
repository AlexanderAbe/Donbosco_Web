const { getTruongKhoiBaseData } = require('../../utils/base-data-helper');
const LopModel = require('../../models/truong-khoi/lop-model');
const LuuYModel = require('../../models/truong-khoi/luu-y-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { getAcademicMonths } = require('../../utils/academic-months');

const getId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const LuuYController = {
    async getPage(req, res) {
        try {
            const idTruongKhoi = req.session.user.id_glv;
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const months = selectedYear ? getAcademicMonths(selectedYear.nien_khoa) : [];
            const requestedMonth = getId(req.query.thang);
            const selectedMonth = months.some(item => item.month === requestedMonth)
                ? requestedMonth
                : new Date().getMonth() + 1;
            const students = selectedYearId
                ? await LuuYModel.getMonthlyNoteStudents(
                    idTruongKhoi, selectedYearId, selectedMonth
                )
                : [];
            const classes = [...new Map(students.map(student => [
                student.id_lop,
                {
                    id_lop: student.id_lop,
                    ten_lop: student.ten_lop,
                    ten_khoi: student.ten_khoi
                }
            ])).values()];

            return res.render('truong-khoi/luu-y', {
                ...getTruongKhoiBaseData(req, 'Lưu ý thiếu nhi'),
                selectedYearId,
                academicYear: selectedYear?.nien_khoa || '',
                months,
                selectedMonth,
                classes,
                students,
                hasData: students.length > 0
            });
        } catch (error) {
            console.error('Lỗi tải trang lưu ý trưởng khối:', error);
            return res.status(500).send('Lỗi máy chủ khi tải trang lưu ý thiếu nhi.');
        }
    },

    async saveEntry(req, res) {
        const idTruongKhoi = req.session.user?.id_glv;
        const yearId = getId(req.body?.nien_khoa);
        const classId = getId(req.body?.id_lop);
        const studentId = getId(req.body?.id_tn);
        const month = getId(req.body?.thang);
        const rawContent = req.body?.noi_dung;

        if (!yearId || !classId || !studentId || !month || month > 12
            || (rawContent != null && typeof rawContent !== 'string')) {
            return res.status(400).json({
                success: false,
                message: 'Thông tin lưu ý không hợp lệ.'
            });
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId } = getCurrentYear(years, req.session);
            if (!selectedYearId || yearId !== selectedYearId) {
                return res.status(400).json({
                    success: false,
                    message: 'Niên khóa không hợp lệ.'
                });
            }

            const content = typeof rawContent === 'string' && rawContent.trim()
                ? rawContent
                : null;
            await LuuYModel.saveMonthlyNote(
                idTruongKhoi, yearId, classId, studentId, month, content
            );
            req.app.get('io')?.to(`note_${yearId}_${classId}_${month}`).emit(
                'note_updated_scoped',
                { yearId, classId, month, studentId, newContent: content ?? '' }
            );
            return res.json({ success: true });
        } catch (error) {
            console.error('Lỗi lưu lưu ý trưởng khối:', error);
            const status = error.code === 'FORBIDDEN' ? 403 : 500;
            return res.status(status).json({
                success: false,
                message: status === 403 ? error.message : 'Không thể lưu lưu ý.'
            });
        }
    }
};

module.exports = LuuYController;
