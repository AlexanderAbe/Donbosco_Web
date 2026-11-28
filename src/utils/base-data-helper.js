/**
 * Hàm tạo dữ liệu cơ bản cho trang Admin
 */
const getAdminBaseData = (req, title) => ({
    title: `${title} - Xứ Đoàn Don Bosco`,
    layout: 'layouts/admin-layout',
    user: req.session.user
});

const getBdhPageClass = (req) => {
    const requestPath = req.path || '/';
    const baseUrl = req.baseUrl || '';
    const routePath = baseUrl && requestPath.startsWith(`${baseUrl}/`)
        ? requestPath.slice(baseUrl.length)
        : requestPath;
    return routePath.split('/').filter(Boolean)[0] || 'dashboard';
};

/**
 * Hàm tạo dữ liệu cơ bản cho trang Ban Điều Hành (BDH)
 */
const getBdhBaseData = (req, title) => ({
    title: `${title} - Xứ Đoàn Don Bosco`,
    layout: 'layouts/bdh-layout',
    user: req.session.user,
    bdhPageClass: getBdhPageClass(req)
});

/**
 * Hàm tạo dữ liệu cơ bản cho trang Giáo Lý Viên (GLV)
 */
const getGlvBaseData = (req, title) => ({
    title: `${title} - Xứ Đoàn Don Bosco`,
    layout: 'layouts/glv-layout',
    user: req.session.user
});

/**
 * Hàm tạo dữ liệu cơ bản cho trang Trưởng Khối
 */
const getTruongKhoiBaseData = (req, title) => ({
    title: `${title} - Xứ Đoàn Don Bosco`,
    layout: 'layouts/truong-khoi-layout',
    user: req.session.user
});

const getCaDoanBaseData = (req, title) => ({
    title: `${title} - Xứ Đoàn Don Bosco`,
    layout: 'layouts/ca-doan-layout',
    user: req.session.user
});

module.exports = { 
    getAdminBaseData, 
    getBdhBaseData,
    getGlvBaseData,
    getTruongKhoiBaseData,
    getCaDoanBaseData
};