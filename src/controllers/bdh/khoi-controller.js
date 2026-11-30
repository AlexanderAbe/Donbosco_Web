const Khoi = require('../../models/bdh/khoi-model');
const NganhModel = require('../../models/bdh/nganh-model');
const { getBdhBaseData } = require('../../utils/base-data-helper');
const { logAction } = require('../../utils/logger');

const redirectWithError = (res, message) => {
    res.redirect(`/bdh/khoi?error=${encodeURIComponent(message)}`);
};

const KhoiController = {
    // 1. Hiển thị trang quản lý khối với 2 bảng (Hoạt động & Tạm ngưng)
    async getTrangQuanLy(req, res) {
        try {
            const [activeList, inactiveList, nganhList] = await Promise.all([
                Khoi.getByStatus(true),
                Khoi.getByStatus(false),
                NganhModel.getAll()
            ]);
            
            // Kết hợp 2 danh sách lại để tính toán STT lớn nhất hiện có
            const allItems = [...activeList, ...inactiveList];
            let maxStt = 0;
            if (allItems && allItems.length > 0) {
                maxStt = Math.max(...allItems.map(item => Number(item.stt) || 0));
            }
            const nextStt = maxStt + 1; // STT tiếp theo tự động tăng

            // Sử dụng helper từ utils để truyền title và layout chuẩn của BDH
            const baseData = getBdhBaseData(req, 'Quản Lý Khối (Ngành)');

            res.render('bdh/khoi', { 
                ...baseData, 
                activeList, 
                inactiveList,
                nganhList,
                nextStt,
                error: req.query.error || null,
                success: req.query.success || null
            });
        } catch (error) {
            console.error(error);
            res.status(500).send("Lỗi server khi tải trang quản lý khối.");
        }
    },

    // 2. Xử lý Thêm mới
    async postCreate(req, res) {
        const { stt, ten_khoi } = req.body;
        try {
            await Khoi.create(stt, ten_khoi);
            
            await logAction(req, `Thêm khối mới thành công (${ten_khoi})`, 'Thành công');
            res.redirect('/bdh/khoi?success=' + encodeURIComponent('Đã thêm khối mới.'));
        } catch (error) {
            console.error(error);
            await logAction(req, `Thêm khối mới thất bại (${ten_khoi})`, 'Thất bại');
            res.status(500).send("Lỗi khi thêm khối.");
        }
    },

    // 3. Cập nhật toàn bộ cài đặt khối trong một lần lưu
    async postUpdate(req, res) {
        const { id, ten_khoi, id_nganh, is_bi_tich, is_active } = req.body;
        try {
            const khoiId = Number(id);
            const tenKhoi = String(ten_khoi || '').trim();
            const rawNganhId = String(id_nganh || '').trim();
            const nganhId = rawNganhId === '' ? null : Number(rawNganhId);
            if (!Number.isInteger(khoiId) || khoiId <= 0 || !tenKhoi || tenKhoi.length > 255) {
                return redirectWithError(res, 'Thông tin khối không hợp lệ.');
            }
            if (nganhId !== null && (!Number.isInteger(nganhId) || nganhId <= 0)) {
                return redirectWithError(res, 'Ngành được chọn không hợp lệ.');
            }
            const isSacrament = String(is_bi_tich) === 'true';
            const isActive = String(is_active) === 'true';
            const updated = await Khoi.updateSettings(khoiId, tenKhoi, nganhId, isSacrament, isActive);
            if (!updated) {
                return redirectWithError(res, 'Không tìm thấy khối hoặc ngành không hoạt động.');
            }
            await logAction(req, `Cập nhật cài đặt khối thành công (ID: ${khoiId})`, 'Thành công');
            res.redirect('/bdh/khoi?success=' + encodeURIComponent('Đã lưu cài đặt khối.'));
        } catch (error) {
            console.error(error);
            await logAction(req, `Cập nhật tên khối thất bại (ID: ${id})`, 'Thất bại');
            res.status(500).send("Lỗi khi cập nhật tên khối.");
        }
    },

    // 4. Xử lý Đổi trạng thái (Bật <-> Tắt)
    async postToggle(req, res) {
        const { id, is_active } = req.body;
        try {
            await Khoi.toggleActive(id, is_active);
            
            const statusText = String(is_active) === 'true' || is_active === true ? 'Kích hoạt' : 'Tạm ngưng';
            await logAction(req, `Thay đổi trạng thái khối thành công (ID: ${id} sang ${statusText})`, 'Thành công');
            res.redirect('/bdh/khoi');
        } catch (error) {
            console.error(error);
            await logAction(req, `Thay đổi trạng thái khối thất bại (ID: ${id})`, 'Thất bại');
            res.status(500).send("Lỗi khi thay đổi trạng thái khối.");
        }
    },

    async postToggleSacrament(req, res) {
        const { id, is_bi_tich } = req.body;
        const isSacrament = String(is_bi_tich) === 'true';
        try {
            await Khoi.toggleSacrament(id, isSacrament);
            await logAction(req, `Thay đổi trạng thái khối bí tích thành công (ID: ${id}, giá trị: ${isSacrament})`, 'Thành công');
            res.redirect('/bdh/khoi');
        } catch (error) {
            console.error(error);
            await logAction(req, `Thay đổi trạng thái khối bí tích thất bại (ID: ${id})`, 'Thất bại');
            res.status(500).send('Lỗi khi thay đổi trạng thái khối bí tích.');
        }
    },

    async postCreateNganh(req, res) {
        const tenNganh = String(req.body.ten_nganh || '').trim();
        if (!tenNganh || tenNganh.length > 100) {
            await logAction(req, 'Thêm ngành thất bại: Tên ngành không hợp lệ', 'Thất bại');
            return redirectWithError(res, 'Tên ngành phải có từ 1 đến 100 ký tự.');
        }

        try {
            await NganhModel.create(tenNganh);
            await logAction(req, `Thêm ngành mới thành công (${tenNganh})`, 'Thành công');
            res.redirect('/bdh/khoi?success=' + encodeURIComponent('Đã thêm ngành mới.'));
        } catch (error) {
            console.error('Lỗi thêm ngành:', error);
            const message = error.code === '23505'
                ? 'Tên ngành đã tồn tại.'
                : 'Không thể thêm ngành. Vui lòng thử lại.';
            await logAction(req, `Thêm ngành thất bại (${tenNganh}): ${message}`, 'Thất bại');
            redirectWithError(res, message);
        }
    },

    async postUpdateNganh(req, res) {
        const idNganh = Number(req.body.id_nganh);
        const tenNganh = String(req.body.ten_nganh || '').trim();
        const isActiveValue = req.body.is_active;
        if (!Number.isInteger(idNganh) || idNganh <= 0 || !tenNganh || tenNganh.length > 100) {
            await logAction(req, 'Cập nhật ngành thất bại: Thông tin không hợp lệ', 'Thất bại');
            return redirectWithError(res, 'Thông tin ngành không hợp lệ.');
        }

        try {
            const updated = await NganhModel.update(idNganh, tenNganh);
            if (!updated) {
                await logAction(req, `Cập nhật ngành thất bại (ID: ${idNganh}): Không tìm thấy ngành`, 'Thất bại');
                return redirectWithError(res, 'Không tìm thấy ngành cần cập nhật.');
            }
            if (isActiveValue === 'true' || isActiveValue === 'false') {
                await NganhModel.toggleActive(idNganh, isActiveValue === 'true');
            }

            await logAction(req, `Cập nhật tên ngành thành công (ID: ${idNganh} -> ${tenNganh})`, 'Thành công');
            res.redirect('/bdh/khoi?success=' + encodeURIComponent('Đã lưu cài đặt ngành.'));
        } catch (error) {
            console.error('Lỗi cập nhật ngành:', error);
            const message = error.code === '23505'
                ? 'Tên ngành đã tồn tại.'
                : 'Không thể cập nhật ngành. Vui lòng thử lại.';
            await logAction(req, `Cập nhật ngành thất bại (ID: ${idNganh}): ${message}`, 'Thất bại');
            redirectWithError(res, message);
        }
    },

    async postToggleNganh(req, res) {
        const idNganh = Number(req.body.id_nganh);
        const isActiveValue = req.body.is_active;
        if (!Number.isInteger(idNganh) || idNganh <= 0 || !['true', 'false'].includes(isActiveValue)) {
            await logAction(req, 'Thay đổi trạng thái ngành thất bại: Thông tin không hợp lệ', 'Thất bại');
            return redirectWithError(res, 'Thông tin trạng thái ngành không hợp lệ.');
        }

        try {
            const updated = await NganhModel.toggleActive(idNganh, isActiveValue === 'true');
            if (!updated) {
                await logAction(req, `Thay đổi trạng thái ngành thất bại (ID: ${idNganh}): Không tìm thấy ngành`, 'Thất bại');
                return redirectWithError(res, 'Không tìm thấy ngành cần cập nhật.');
            }

            const statusText = updated.is_active ? 'Kích hoạt' : 'Tạm ngưng';
            await logAction(req, `Thay đổi trạng thái ngành thành công (ID: ${idNganh} sang ${statusText})`, 'Thành công');
            res.redirect('/bdh/khoi');
        } catch (error) {
            console.error('Lỗi thay đổi trạng thái ngành:', error);
            await logAction(req, `Thay đổi trạng thái ngành thất bại (ID: ${idNganh})`, 'Thất bại');
            redirectWithError(res, 'Không thể thay đổi trạng thái ngành. Vui lòng thử lại.');
        }
    },

    async postAssignNganh(req, res) {
        const idKhoi = Number(req.body.id_khoi);
        const rawNganhId = String(req.body.id_nganh || '').trim();
        const idNganh = rawNganhId === '' ? null : Number(rawNganhId);
        if (
            !Number.isInteger(idKhoi)
            || idKhoi <= 0
            || (idNganh !== null && (!Number.isInteger(idNganh) || idNganh <= 0))
        ) {
            await logAction(req, 'Gán ngành cho khối thất bại: Thông tin không hợp lệ', 'Thất bại');
            return redirectWithError(res, 'Thông tin gán ngành cho khối không hợp lệ.');
        }

        try {
            const updated = await Khoi.assignNganh(idKhoi, idNganh);
            if (!updated) {
                await logAction(req, `Gán ngành cho khối thất bại (ID khối: ${idKhoi})`, 'Thất bại');
                return redirectWithError(res, 'Không tìm thấy khối hoặc ngành không hoạt động.');
            }

            await logAction(req, `Cập nhật ngành cho khối thành công (ID khối: ${idKhoi}, ID ngành: ${idNganh ?? 'trống'})`, 'Thành công');
            res.redirect('/bdh/khoi');
        } catch (error) {
            console.error('Lỗi gán ngành cho khối:', error);
            await logAction(req, `Gán ngành cho khối thất bại (ID khối: ${idKhoi})`, 'Thất bại');
            redirectWithError(res, 'Không thể gán ngành cho khối. Vui lòng thử lại.');
        }
    }
};

module.exports = KhoiController;