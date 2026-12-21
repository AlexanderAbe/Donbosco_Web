const MienGiamHocPhiModel = require('../../models/bdh/mien-giam-hoc-phi-model');
const { getBdhBaseData } = require('../../utils/base-data-helper');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { logAction } = require('../../utils/logger');

const validPercentages = [25, 50, 100];
const validStatuses = ['Chờ duyệt', 'Đã duyệt'];
const positiveId = value => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const validationError = message => {
    const error = new Error(message);
    error.code = 'INVALID_INPUT';
    return error;
};

const sendMutationError = (res, error, fallbackMessage) => {
    if (error.code === 'INVALID_INPUT') {
        return res.status(400).json({ error: error.message });
    }
    if (error.code === 'NOT_FOUND') {
        return res.status(404).json({ error: error.message });
    }
    if (error.code === '23505') {
        return res.status(409).json({ error: 'Thiếu nhi đã có hồ sơ miễn giảm trong niên khóa này.' });
    }
    if (
        error.code === '23514'
        || (error.code === 'P0001' && String(error.message).includes('Tổng tiền đã thu'))
    ) {
        return res.status(409).json({
            error: 'Không thể cập nhật vì tổng học phí đã thu vượt số tiền còn phải đóng sau miễn giảm.'
        });
    }
    console.error('Lỗi thao tác xét duyệt miễn giảm học phí:', error);
    return res.status(500).json({ error: fallbackMessage });
};

const getState = async yearId => {
    const [records, eligibleStudents] = await Promise.all([
        MienGiamHocPhiModel.getRecords(yearId),
        MienGiamHocPhiModel.getEligibleStudents(yearId)
    ]);
    return { records, eligibleStudents };
};

const MienGiamHocPhiController = {
    async getPage(req, res) {
        try {
            const years = await MienGiamHocPhiModel.getAcademicYears();
            const requestedYearId = positiveId(req.query.nien_khoa);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const yearId = years.some(year => year.id_cau_hinh_nam_hoc === requestedYearId)
                ? requestedYearId
                : selectedYearId;
            const { records, eligibleStudents } = yearId
                ? await getState(yearId)
                : { records: [], eligibleStudents: [] };

            return res.render('bdh/mien-giam-hoc-phi', {
                ...getBdhBaseData(req, 'Xét duyệt miễn giảm học phí'),
                years,
                selectedYearId: yearId,
                selectedYear: years.find(year => year.id_cau_hinh_nam_hoc === yearId) || selectedYear,
                records,
                eligibleStudents
            });
        } catch (error) {
            console.error('Lỗi tải trang xét duyệt miễn giảm học phí:', error);
            return res.status(500).send('Không thể tải trang xét duyệt miễn giảm học phí.');
        }
    },

    async getDetails(req, res) {
        const reliefId = positiveId(req.params.id);
        if (!reliefId) return res.status(400).json({ error: 'Mã hồ sơ miễn giảm không hợp lệ.' });

        try {
            const details = await MienGiamHocPhiModel.getDetails(reliefId);
            if (!details) return res.status(404).json({ error: 'Không tìm thấy hồ sơ miễn giảm.' });
            return res.json(details);
        } catch (error) {
            console.error('Lỗi tải chi tiết hồ sơ miễn giảm:', error);
            return res.status(500).json({ error: 'Không thể tải chi tiết hồ sơ miễn giảm.' });
        }
    },

    async create(req, res) {
        const yearId = positiveId(req.body.yearId);
        const requestedStudentIds = Array.isArray(req.body.studentIds)
            ? req.body.studentIds
            : req.body.studentId === undefined ? [] : [req.body.studentId];
        const studentIds = requestedStudentIds.map(positiveId);
        const percentage = Number(req.body.percentage);
        const status = 'Chờ duyệt';
        const reason = String(req.body.reason || '').trim();
        const internalNote = String(req.body.internalNote || '').trim();
        if (!yearId || !studentIds.length || studentIds.length > 100
            || studentIds.some(id => !id)
            || new Set(studentIds).size !== studentIds.length
            || !validPercentages.includes(percentage)
            || !reason || reason.length > 2000 || internalNote.length > 2000) {
            return sendMutationError(res, validationError('Thông tin hồ sơ miễn giảm không hợp lệ.'), '');
        }

        try {
            const reliefIds = await MienGiamHocPhiModel.createBulk({
                yearId,
                studentIds,
                percentage,
                status,
                reason,
                internalNote,
                idTk: req.session.user.id_tk
            });
            const state = await getState(yearId);
            await logAction(req, `Tạo ${reliefIds.length} hồ sơ miễn giảm học phí`, 'Thành công');
            return res.status(201).json({ ...state, createdCount: reliefIds.length });
        } catch (error) {
            await logAction(req, `Tạo ${studentIds.length} hồ sơ miễn giảm học phí thất bại`, 'Thất bại');
            return sendMutationError(res, error, 'Không thể tạo hồ sơ miễn giảm.');
        }
    },

    async update(req, res) {
        const yearId = positiveId(req.body.yearId);
        const reliefId = positiveId(req.params.id);
        const percentage = req.body.percentage === undefined ? undefined : Number(req.body.percentage);
        const status = req.body.status === undefined ? undefined : String(req.body.status);
        const internalNote = req.body.internalNote === undefined
            ? undefined
            : String(req.body.internalNote || '').trim();
        if (!yearId || !reliefId
            || (percentage !== undefined && !validPercentages.includes(percentage))
            || (status !== undefined && !validStatuses.includes(status))
            || (internalNote !== undefined && internalNote.length > 2000)
            || (percentage === undefined && status === undefined && internalNote === undefined)) {
            return sendMutationError(res, validationError('Thông tin cập nhật hồ sơ không hợp lệ.'), '');
        }

        try {
            await MienGiamHocPhiModel.update({
                reliefId,
                yearId,
                percentage,
                status,
                internalNote,
                idTk: req.session.user.id_tk
            });
            const state = await getState(yearId);
            const record = state.records.find(item => item.id_mien_giam === reliefId);
            await logAction(req, `Cập nhật hồ sơ miễn giảm ID ${reliefId}`, 'Thành công');
            return res.json({ ...state, record });
        } catch (error) {
            await logAction(req, `Cập nhật hồ sơ miễn giảm ID ${reliefId} thất bại`, 'Thất bại');
            return sendMutationError(res, error, 'Không thể cập nhật hồ sơ miễn giảm.');
        }
    },

    async updateBulk(req, res) {
        const yearId = positiveId(req.body.yearId);
        const requestedIds = Array.isArray(req.body.reliefIds) ? req.body.reliefIds : [];
        const parsedIds = requestedIds.map(positiveId);
        const reliefIds = [...new Set(parsedIds.filter(Boolean))];
        const percentage = req.body.percentage === undefined ? undefined : Number(req.body.percentage);
        const status = req.body.status === undefined ? undefined : String(req.body.status);
        if (!yearId || !reliefIds.length || requestedIds.length !== parsedIds.filter(Boolean).length
            || requestedIds.length > 100
            || (percentage !== undefined && !validPercentages.includes(percentage))
            || (status !== undefined && !validStatuses.includes(status))
            || (percentage === undefined && status === undefined)) {
            return sendMutationError(res, validationError('Danh sách hồ sơ hoặc thao tác hàng loạt không hợp lệ.'), '');
        }

        try {
            await MienGiamHocPhiModel.updateBulk({
                yearId,
                reliefIds,
                percentage,
                status,
                idTk: req.session.user.id_tk
            });
            const state = await getState(yearId);
            const records = state.records.filter(item => reliefIds.includes(item.id_mien_giam));
            await logAction(req, `Cập nhật hàng loạt ${reliefIds.length} hồ sơ miễn giảm`, 'Thành công');
            return res.json({ ...state, records });
        } catch (error) {
            await logAction(req, `Cập nhật hàng loạt ${reliefIds.length} hồ sơ miễn giảm thất bại`, 'Thất bại');
            return sendMutationError(res, error, 'Không thể cập nhật các hồ sơ đã chọn.');
        }
    }
};

module.exports = MienGiamHocPhiController;
