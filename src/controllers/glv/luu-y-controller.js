const BaseGlvModel = require('../../models/glv/base-glv-model');
const LuuYModel = require('../../models/glv/luu-y-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { getAcademicMonths } = require('../../utils/academic-months');

const getId = value => {
    const id = Number.parseInt(value, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const LuuYController = {
    async getPage(req, res) {
        try {
            const idGlv = req.session.user.id_glv;
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const classes = selectedYearId
                ? await BaseGlvModel.getAssignedClasses(idGlv, selectedYearId)
                : [];
            const requestedClass = getId(req.query.id_lop);
            const selectedClassId = classes.some(item => item.id_lop === requestedClass)
                ? requestedClass
                : classes[0]?.id_lop;
            const requestedMonth = getId(req.query.thang);
            const selectedMonth = requestedMonth && requestedMonth <= 12
                ? requestedMonth
                : new Date().getMonth() + 1;
            const students = selectedYearId && selectedClassId
                ? await LuuYModel.getMonthlyNoteStudents(
                    idGlv, selectedYearId, selectedClassId, selectedMonth
                )
                : [];

            return res.render('glv/luu-y', {
                title: 'Lưu ý thiếu nhi',
                selectedYearId,
                academicYear: selectedYear?.nien_khoa || '',
                classes,
                selectedClassId,
                selectedMonth,
                months: selectedYear ? getAcademicMonths(selectedYear.nien_khoa) : [],
                students
            });
        } catch (error) {
            console.error('Lỗi tải trang lưu ý thiếu nhi GLV:', error);
            return res.status(500).send('Lỗi máy chủ khi tải trang lưu ý thiếu nhi.');
        }
    },

    async saveEntry(req, res) {
        const idGlv = req.session.user?.id_glv;
        const yearId = getId(req.body?.nien_khoa);
        const classId = getId(req.body?.id_lop);
        const month = getId(req.body?.thang);
        const studentId = getId(req.body?.id_tn);
        const rawContent = req.body?.noi_dung;

        if (!yearId || !classId || !month || month > 12 || !studentId
            || (rawContent != null && typeof rawContent !== 'string')) {
            return res.status(400).json({
                success: false,
                message: 'Thông tin lưu ý không hợp lệ.'
            });
        }

        const content = typeof rawContent === 'string' && rawContent.trim()
            ? rawContent
            : null;
        try {
            await LuuYModel.saveMonthlyNote(
                idGlv, yearId, classId, month, studentId, content
            );
            req.app.get('io')?.to(`note_${yearId}_${classId}_${month}`).emit(
                'note_updated_scoped',
                { yearId, classId, month, studentId, newContent: content ?? '' }
            );
            return res.json({ success: true });
        } catch (error) {
            console.error('Lỗi lưu lưu ý thiếu nhi GLV:', error);
            const status = error.code === 'FORBIDDEN' ? 403 : 500;
            return res.status(status).json({
                success: false,
                message: status === 403 ? error.message : 'Không thể lưu lưu ý.'
            });
        }
    }
};

module.exports = LuuYController;
