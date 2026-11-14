const WeightModel = require('../../models/bdh/weight-model');
const { getBdhBaseData } = require('../../utils/base-data-helper');
const { logAction } = require('../../utils/logger'); // Import helper ghi log

// Hiển thị trang cấu hình hệ điểm & danh sách lịch sử
exports.getWeightPage = async (req, res) => {
    try {
        const configs = await WeightModel.getAllConfigs();
        res.render('bdh/weight', {
            ...getBdhBaseData(req, 'Hệ điểm & Bài kiểm tra'),
            configs
        });
    } catch (error) {
        console.error('❌ Lỗi tải trang cấu hình:', error);
        res.status(500).send('Lỗi máy chủ');
    }
};

// Xử lý lưu cấu hình mới khi submit form
exports.saveWeightConfig = async (req, res) => {
    const { nien_khoa, trong_so_hoc_tap, trong_so_ky_luat, trong_so_diem_chuyen_can, so_luong_bai_ktra, stt_khoi_ket_thuc, muc_hoc_phi } = req.body;
    const mucHocPhi = Number(muc_hoc_phi);

    try {
        if (
            muc_hoc_phi === undefined
            || String(muc_hoc_phi).trim() === ''
            || !Number.isFinite(mucHocPhi)
            || mucHocPhi < 0
        ) {
            const configs = await WeightModel.getAllConfigs();
            await logAction(req, `Thêm mới cấu hình hệ điểm cho niên khóa "${nien_khoa || 'Không rõ'}" thất bại: Mức học phí không hợp lệ`, 'Thất bại');
            return res.status(400).render('bdh/weight', {
                ...getBdhBaseData(req, 'Hệ điểm & Bài kiểm tra'),
                configs,
                error: 'Mức học phí phải là số không âm.'
            });
        }

        await WeightModel.createConfig(
            nien_khoa,
            parseFloat(trong_so_hoc_tap),
            parseFloat(trong_so_ky_luat),
            parseFloat(trong_so_diem_chuyen_can),
            parseInt(so_luong_bai_ktra),
            parseInt(stt_khoi_ket_thuc) || 11,
            mucHocPhi
        );

        // --- GHI AUDIT LOG: Thành công ---
        await logAction(req, `Thêm mới cấu hình hệ điểm cho niên khóa "${nien_khoa}"`, 'Thành công');

        // Lấy lại danh sách cấu hình để render trang kèm thông báo thành công
        const configs = await WeightModel.getAllConfigs();
        return res.render('bdh/weight', {
            ...getBdhBaseData(req, 'Hệ điểm & Bài kiểm tra'),
            configs,
            success: `Đã lưu thành công niên khóa ${nien_khoa}!`
        });

    } catch (error) {
        console.error('❌ Lỗi lưu cấu hình:', error);

        // --- GHI AUDIT LOG: Thất bại ---
        await logAction(req, `Thêm mới cấu hình hệ điểm cho niên khóa "${nien_khoa || 'Không rõ'}" thất bại`, 'Thất bại');
        
        // Lấy lại danh sách cấu hình để khi render lại trang vẫn hiển thị đúng bảng lịch sử
        const configs = await WeightModel.getAllConfigs();
        let errorMsg = "Đã xảy ra lỗi khi lưu dữ liệu!";

        // Kiểm tra lỗi trùng niên khóa từ Trigger hoặc mã lỗi Unique constraint của PostgreSQL (23505)
        if (error.message.includes("Không được lưu trùng niên khóa") || error.code === '23505') {
            errorMsg = "Không được lưu trùng niên khóa!";
        }

        // Render lại trang kèm thông báo lỗi (Toast đỏ)
        return res.render('bdh/weight', {
            ...getBdhBaseData(req, 'Hệ điểm & Bài kiểm tra'),
            configs,
            error: errorMsg
        });
    }
};