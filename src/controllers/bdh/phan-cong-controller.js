const PhanCongModel = require('../../models/bdh/phan-cong-model');
const { getBdhBaseData } = require('../../utils/base-data-helper');
const { logAction } = require('../../utils/logger');

const getYearId = (value, years) => {
    const id = Number.parseInt(value, 10);
    return years.some(year => year.id_cau_hinh_nam_hoc === id) ? id : years[0]?.id_cau_hinh_nam_hoc || null;
};

const parseId = value => Number.parseInt(value, 10);

const parseIdList = value => {
    const values = Array.isArray(value) ? value : [value];
    return values.map(parseId).filter(Number.isInteger);
};

const redirect = (res, yearId, message, isError = false) => {
    const params = new URLSearchParams();
    if (yearId) params.set('nien_khoa', yearId);
    if (message) params.set(isError ? 'error' : 'message', message);
    res.redirect(`/bdh/phan-cong?${params.toString()}`);
};

const PhanCongController = {
    // Thay thế hàm getTrangQuanLy hiện tại trong PhanCongController của bạn bằng đoạn này:
    async getTrangQuanLy(req, res) {
        try {
            const years = await PhanCongModel.getAcademicYears();
            const selectedYearId = getYearId(req.query.nien_khoa, years);
            const data = selectedYearId
                ? await PhanCongModel.getPageData(selectedYearId)
                : { classes: [], glvList: [], classAssignments: [], truongKhoiList: [] };

            // === XỬ LÝ LỌC GLV CHƯA ĐƯỢC PHÂN CÔNG ===
            let availableGlvList = [];
            if (selectedYearId && data.glvList.length) {
                // 1. Lấy danh sách ID các GLV đã được phân công vào lớp
                const assignedClassGlvIds = data.classAssignments.map(item => item.id_glv);
                
                // 2. Lấy danh sách ID các Trưởng khối hiện tại (lọc bỏ giá trị null/undefined nếu có)
                const assignedTruongKhoiIds = data.truongKhoiList.map(item => item.id_glv).filter(Boolean);
                
                // 3. Gom chung tất cả ID đã có phân công thành một Set để tối ưu tốc độ tìm kiếm
                const busyGlvIds = new Set([...assignedClassGlvIds, ...assignedTruongKhoiIds]);
                
                // 4. Lọc mảng glvList gốc chỉ giữ lại những người chưa có trong tập "bận"
                availableGlvList = data.glvList.filter(glv => !busyGlvIds.has(glv.id_glv));
            }

            res.render('bdh/phan-cong', {
                ...getBdhBaseData(req, 'Phân Công Nhân Sự'),
                years,
                selectedYearId,
                ...data, // Sẽ tự động bao gồm classes, glvList, classAssignments, truongKhoiList, khoiGlvMapping
                availableGlvList,
                message: req.query.message || null,
                error: req.query.error || null
            });
        } catch (error) {
            console.error('Lỗi tải trang phân công:', error);
            res.status(500).send('Lỗi server khi tải trang phân công.');
        }
    },

    async postAssignGlv(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idGlv = parseId(req.body.id_glv);
        const idLop = parseId(req.body.id_lop);

        try {
            await PhanCongModel.assignGlv(idGlv, idLop, yearId);
            
            await logAction(req, `Phân công giáo lý viên thành công (GLV ID: ${idGlv} vào Lớp ID: ${idLop})`, 'Thành công');
            redirect(res, yearId, 'Đã phân công GLV vào lớp.');
        } catch (error) {
            console.error('Lỗi phân công GLV:', error);
            const message = error.code === '23505'
                ? 'GLV này đã được phân công vào lớp trong niên khóa này.'
                : error.message || 'Không thể phân công GLV.';
            
            await logAction(req, `Phân công giáo lý viên thất bại (GLV ID: ${idGlv}): ${message}`, 'Thất bại');
            redirect(res, yearId, message, true);
        }
    },

    async postAssignGlvBulk(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idLop = parseId(req.body.id_lop);
        const idGlvList = parseIdList(req.body.id_glv);

        if (!Number.isInteger(yearId) || !Number.isInteger(idLop) || !idGlvList.length) {
            await logAction(req, `Phân công GLV hàng loạt thất bại: Thiếu thông tin lớp hoặc danh sách GLV`, 'Thất bại');
            return redirect(res, yearId, 'Vui lòng chọn lớp và ít nhất một GLV.', true);
        }

        try {
            const assignedCount = await PhanCongModel.assignGlvBulk(idGlvList, idLop, yearId);
            const messageText = assignedCount
                ? `Đã phân công ${assignedCount} GLV vào lớp.`
                : 'Các GLV đã chọn đều đã được phân công vào lớp này.';

            await logAction(req, `Phân công GLV hàng loạt thành công (${assignedCount} GLV vào Lớp ID: ${idLop})`, 'Thành công');
            redirect(res, yearId, messageText);
        } catch (error) {
            console.error('Lỗi phân công GLV hàng loạt:', error);
            const message = error.message || 'Không thể phân công GLV hàng loạt.';
            await logAction(req, `Phân công GLV hàng loạt thất bại (Lớp ID: ${idLop}): ${message}`, 'Thất bại');
            redirect(res, yearId, message, true);
        }
    },

    async postRemoveGlv(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idPhanCongGlv = parseId(req.body.id_phan_cong_glv);

        try {
            await PhanCongModel.removeGlv(idPhanCongGlv, yearId);
            
            await logAction(req, `Gỡ phân công giáo lý viên thành công (ID phân công: ${idPhanCongGlv})`, 'Thành công');
            redirect(res, yearId, 'Đã gỡ phân công GLV.');
        } catch (error) {
            console.error('Lỗi gỡ phân công GLV:', error);
            await logAction(req, `Gỡ phân công giáo lý viên thất bại (ID phân công: ${idPhanCongGlv})`, 'Thất bại');
            redirect(res, yearId, 'Không thể gỡ phân công GLV.', true);
        }
    },

    async postAssignTruongKhoi(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idGlv = parseId(req.body.id_glv);
        const idKhoi = parseId(req.body.id_khoi);

        try {
            await PhanCongModel.assignTruongKhoi(idGlv, idKhoi, yearId);
            
            await logAction(req, `Phân công Trưởng khối thành công (GLV ID: ${idGlv} cho Khối ID: ${idKhoi})`, 'Thành công');
            redirect(res, yearId, 'Đã cập nhật Trưởng khối.');
        } catch (error) {
            console.error('Lỗi phân công Trưởng khối:', error);
            
            // Thêm check mã lỗi 23505 (Unique constraint violation trong PostgreSQL) 
            // để bắt trường hợp vô tình chọn trùng 1 GLV làm trưởng khối 2 lần trong cùng 1 khối
            let message = error.message;
            if (error.code === '23505') {
                message = 'Giáo lý viên này đã là Trưởng khối của khối này rồi.';
            } else if (!message) {
                message = 'Không thể phân công Trưởng khối.';
            }
            
            await logAction(req, `Phân công Trưởng khối thất bại (GLV ID: ${idGlv}): ${message}`, 'Thất bại');
            redirect(res, yearId, message, true);
        }
    },

    async postRemoveTruongKhoi(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idPhanCongTruong = parseId(req.body.id_phan_cong_truong);

        try {
            await PhanCongModel.removeTruongKhoi(idPhanCongTruong, yearId);
            
            await logAction(req, `Gỡ Trưởng khối thành công (ID phân công trưởng: ${idPhanCongTruong})`, 'Thành công');
            redirect(res, yearId, 'Đã gỡ Trưởng khối.');
        } catch (error) {
            console.error('Lỗi gỡ Trưởng khối:', error);
            await logAction(req, `Gỡ Trưởng khối thất bại (ID phân công trưởng: ${idPhanCongTruong})`, 'Thất bại');
            redirect(res, yearId, 'Không thể gỡ Trưởng khối.', true);
        }
    },

    async postSetTruongKhoiChinh(req, res) {
        const yearId = parseId(req.body.id_cau_hinh_nam_hoc);
        const idPhanCongTruong = parseId(req.body.id_phan_cong_truong);

        if (!Number.isInteger(yearId) || !Number.isInteger(idPhanCongTruong)) {
            return redirect(res, yearId, 'Thông tin phân công trưởng khối không hợp lệ.', true);
        }

        try {
            await PhanCongModel.setTruongKhoiChinh(idPhanCongTruong, yearId);
            await logAction(
                req,
                `Đặt trưởng khối chính thành công (ID phân công: ${idPhanCongTruong})`,
                'Thành công'
            );
            redirect(res, yearId, 'Đã cập nhật trưởng khối chính.');
        } catch (error) {
            console.error('Lỗi cập nhật trưởng khối chính:', error);
            const message = error.code === '23505'
                ? 'Khối này đã có trưởng khối chính. Vui lòng tải lại trang.'
                : error.message || 'Không thể cập nhật trưởng khối chính.';
            await logAction(
                req,
                `Đặt trưởng khối chính thất bại (ID phân công: ${idPhanCongTruong}): ${message}`,
                'Thất bại'
            );
            redirect(res, yearId, message, true);
        }
    }
};

module.exports = PhanCongController;