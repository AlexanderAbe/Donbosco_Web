const HolidayModel = require('../../models/admin/holiday-model');
const { getAdminBaseData } = require('../../utils/base-data-helper');
const { logAction } = require('../../utils/logger');

const sessionTypes = ['Lễ Thứ 3', 'Lễ Thứ 5', 'Lễ Chúa Nhật', 'Học Giáo Lý'];
const sessionTypesByWeekday = new Map([
    [0, ['Lễ Chúa Nhật', 'Học Giáo Lý']],
    [2, ['Lễ Thứ 3']],
    [4, ['Lễ Thứ 5']]
]);

const isValidDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

exports.getHolidays = async (req, res) => {
    try {
        const holidays = await HolidayModel.getAll();
        return res.render('admin/holidays', {
            ...getAdminBaseData(req, 'Quản lý ngày nghỉ điểm danh'),
            holidays,
            success: req.query.success === 'created'
                ? 'Đã thêm ngày nghỉ.'
                : req.query.success === 'deleted'
                    ? 'Đã xóa ngày nghỉ.'
                    : null,
            error: req.query.error === 'conflict'
                ? 'Ngày nghỉ này đã được khai báo hoặc đã có ngày nghỉ bao phủ buổi đó.'
                : req.query.error === 'invalid'
                    ? 'Thông tin ngày nghỉ không hợp lệ.'
                    : null
        });
    } catch (error) {
        console.error('Lỗi tải danh sách ngày nghỉ:', error);
        return res.status(500).send('Không thể tải danh sách ngày nghỉ.');
    }
};

exports.createHoliday = async (req, res) => {
    const date = typeof req.body.date === 'string' ? req.body.date.trim() : '';
    const rawSessionType = typeof req.body.session_type === 'string'
        ? req.body.session_type.trim()
        : '';
    const sessionType = rawSessionType || null;
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    const weekday = isValidDate(date) ? new Date(`${date}T00:00:00Z`).getUTCDay() : null;
    const scheduledSessionTypes = sessionTypesByWeekday.get(weekday) || [];

    if (!isValidDate(date)
        || !scheduledSessionTypes.length
        || (sessionType && !sessionTypes.includes(sessionType))
        || (sessionType && !scheduledSessionTypes.includes(sessionType))
        || reason.length > 250) {
        return res.redirect('/admin/holidays?error=invalid');
    }

    try {
        const holiday = await HolidayModel.create({ date, sessionType, reason });
        await logAction(
            req,
            `Thêm ngày nghỉ điểm danh (${date}${sessionType ? ` - ${sessionType}` : ' - cả ngày'})`,
            'Thành công'
        );
        return res.redirect('/admin/holidays?success=created');
    } catch (error) {
        if (error.code === 'HOLIDAY_CONFLICT' || error.code === '23505') {
            return res.redirect('/admin/holidays?error=conflict');
        }
        console.error('Lỗi thêm ngày nghỉ:', error);
        await logAction(req, `Thêm ngày nghỉ điểm danh thất bại (${date}): ${error.message}`, 'Thất bại');
        return res.status(500).send('Không thể thêm ngày nghỉ.');
    }
};

exports.deleteHoliday = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
        return res.redirect('/admin/holidays?error=invalid');
    }

    try {
        const deleted = await HolidayModel.delete(id);
        if (!deleted) return res.status(404).send('Không tìm thấy ngày nghỉ cần xóa.');
        await logAction(req, `Xóa ngày nghỉ điểm danh (ID: ${id})`, 'Thành công');
        return res.redirect('/admin/holidays?success=deleted');
    } catch (error) {
        console.error(`Lỗi xóa ngày nghỉ ID ${id}:`, error);
        await logAction(req, `Xóa ngày nghỉ điểm danh thất bại (ID: ${id}): ${error.message}`, 'Thất bại');
        return res.status(500).send('Không thể xóa ngày nghỉ.');
    }
};
