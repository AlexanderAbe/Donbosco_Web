const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/glv/dashboard-controller');
const danhSachLopController = require('../controllers/glv/danh-sach-lop-controller');
const hocPhiController = require('../controllers/glv/hoc-phi-controller');
const bangDiemController = require('../controllers/glv/bang-diem-controller');
const kiemTraController = require('../controllers/glv/kiem-tra-controller');
const kyLuatController = require('../controllers/glv/ky-luat-controller');
const luuYController = require('../controllers/glv/luu-y-controller');
const diemDanhController = require('../controllers/glv/diem-danh-controller');
const profileController = require('../controllers/glv/profile-controller'); // Khai báo controller profile của bạn
const { isAuthenticated } = require('../middlewares/auth-middleware');
const { checkRole } = require('../middlewares/role-middleware');

// Bảo vệ toàn bộ các route con bên trong /glv (Chỉ tài khoản đang active role là glv mới truy cập được)
router.use(isAuthenticated, checkRole('glv'));

// Dashboard
router.get(['/', '/dashboard'], dashboardController.getDashboard);

// Hồ sơ cá nhân
router.get('/profile', profileController.getProfile);
router.post('/profile/update', profileController.updateProfile);

// Danh sách lớp
router.get('/danh-sach-lop', danhSachLopController.getDanhSachLop);
router.get('/danh-sach-lop/:id/detail', danhSachLopController.getStudentDetail);
router.post('/danh-sach-lop/:id/update', danhSachLopController.updateStudent);
router.post('/danh-sach-lop/:id/status', danhSachLopController.updateStudentStatus);
router.get('/hoc-phi', hocPhiController.getHocPhi);
router.get('/hoc-phi/export', hocPhiController.exportClass);
router.get('/hoc-phi/students/:id/history', hocPhiController.getStudentHistory);
router.post('/hoc-phi/students/:id/collect', hocPhiController.recordPayment);
router.post('/hoc-phi/students/:id/payments/:paymentId/cancel', hocPhiController.cancelPayment);

// Bảng điểm
router.get('/bang-diem', bangDiemController.getBangDiem);
router.get('/bang-diem/realtime-data', bangDiemController.getRealtimeScores);
router.get('/bang-diem/communication-slips', bangDiemController.getCommunicationSlips);
router.get('/bang-diem/communication-slips/pdf', bangDiemController.exportCommunicationSlipsPdf);
router.post('/bang-diem/export', bangDiemController.exportScores);
router.post('/bang-diem/export-personal-pdf', bangDiemController.exportPersonalScoresPdf);
router.post('/bang-diem/:id/update-result', bangDiemController.updateResult);

// Kiểm tra
router.get('/kiem-tra', kiemTraController.getKiemTra);
router.get('/kiem-tra/exam-date', kiemTraController.getExamDate);
router.post('/kiem-tra/export', kiemTraController.exportExamScores);
router.post('/kiem-tra/save', kiemTraController.saveKiemTra);
router.post('/kiem-tra/entry-save', kiemTraController.saveExamScoreEntry);

// Kỷ luật
router.get('/ky-luat', kyLuatController.getKyLuat);
router.post('/ky-luat/export', kyLuatController.exportDisciplineScores);
router.post('/ky-luat/save', kyLuatController.saveKyLuat);
router.post('/ky-luat/entry-save', kyLuatController.saveDisciplineScoreEntry);

// Lưu ý thiếu nhi
router.get('/luu-y', luuYController.getPage);
router.post('/luu-y/entry-save', luuYController.saveEntry);

// Điểm danh
router.get('/diem-danh', diemDanhController.getDiemDanh);
router.get('/diem-danh/qr', diemDanhController.getQrDiemDanh);
router.post('/diem-danh/export', diemDanhController.exportMonthlyAttendance);
router.post('/diem-danh/qr/save', diemDanhController.saveQrDiemDanh);
router.post('/diem-danh/entry-save', diemDanhController.saveAttendanceEntry);
router.post('/diem-danh/scan', diemDanhController.scanDiemDanh);

module.exports = router;