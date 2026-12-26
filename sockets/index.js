const { Server } = require('socket.io');
const sessionMiddleware = require('../config/session');
const registerRoomHandlers = require('./room-handlers');
const registerExamSocket = require('./exam');
const registerDisciplineSocket = require('./discipline');
const registerNoteSocket = require('./note');
const registerAttendanceSocket = require('./attendance');

const initializeSocketServer = server => {
    const io = new Server(server);
    io.engine.use(sessionMiddleware);

    const activeLocks = {
        exam: new Map(),
        discipline: new Map(),
        note: new Map(),
        attendance: new Map()
    };

    io.on('connection', socket => {
        console.log('Một client đã kết nối, ID:', socket.id);
        socket.data.examRoomRoles = new Map();
        socket.data.disciplineRoomRoles = new Map();
        socket.data.noteRoomRoles = new Map();
        socket.data.attendanceRoomRoles = new Map();

        registerRoomHandlers(socket);
        const releaseLocks = [
            registerExamSocket(io, socket, activeLocks.exam),
            registerDisciplineSocket(io, socket, activeLocks.discipline),
            registerNoteSocket(io, socket, activeLocks.note),
            registerAttendanceSocket(io, socket, activeLocks.attendance)
        ];

        socket.on('disconnecting', () => releaseLocks.forEach(release => release()));
        socket.on('disconnect', () => {
            console.log('Client đã ngắt kết nối:', socket.id);
        });
    });

    return io;
};

module.exports = initializeSocketServer;
