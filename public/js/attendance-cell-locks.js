(() => {
    window.createAttendanceCellLockManager = ({
        socket,
        inputs,
        yearId: requestedYearId,
        onStateChange = () => {},
        onError = () => {}
    }) => {
        const remoteLocks = new Map();
        const localOwners = new Map();
        const pending = new Map();
        const focusGeneration = new WeakMap();
        const getContext = input => ({
            yearId: Number(input.dataset.lockYearId),
            classId: Number(input.dataset.lockClassId),
            studentId: Number(input.dataset.lockStudentId),
            attendanceDate: input.dataset.lockAttendanceDate,
            sessionType: input.dataset.lockSessionType
        });
        const keyFor = context => [
            context.yearId,
            context.classId,
            context.attendanceDate,
            context.sessionType,
            context.studentId
        ].join(':');
        const roomFor = context =>
            `attendance_${context.yearId}_${context.classId}_${context.attendanceDate}_${encodeURIComponent(context.sessionType)}`;
        const roomList = [...new Map(inputs.map(input => {
            const context = getContext(input);
            return [roomFor(context), {
                classId: context.classId,
                attendanceDate: context.attendanceDate,
                sessionType: context.sessionType
            }];
        })).values()];
        const yearId = Number(requestedYearId || inputs[0]?.dataset.lockYearId);
        let ready = false;

        const updateState = () => {
            inputs.forEach(input => {
                const role = remoteLocks.get(keyFor(getContext(input)));
                input.classList.toggle('is-locked-by-truong-khoi', role === 'truong-khoi');
                input.classList.toggle('is-locked-by-glv', role === 'glv');
                if (role) {
                    input.dataset.remoteLockRole = role;
                    input.title = role === 'glv'
                        ? 'Ô đang được giáo lý viên khác chỉnh sửa.'
                        : 'Ô đang được trưởng khối khác chỉnh sửa.';
                } else {
                    delete input.dataset.remoteLockRole;
                    input.title = 'Nhập mã: - / S / T / P / V';
                }
            });
            onStateChange({ ready });
        };

        const emitWithTimeout = (eventName, payload, callback) => {
            let settled = false;
            const timer = window.setTimeout(() => {
                if (settled) return;
                settled = true;
                callback({ ok: false, error: 'Hết thời gian chờ đồng bộ khóa ô điểm danh.' });
            }, 5000);
            socket.emit(eventName, payload, response => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                callback(response || { ok: false, error: 'Không nhận được xác nhận khóa ô điểm danh.' });
            });
        };

        const joinRooms = () => {
            ready = false;
            remoteLocks.clear();
            updateState();
            if (!roomList.length) {
                ready = true;
                updateState();
                return;
            }
            emitWithTimeout('join_attendance_rooms', { yearId, rooms: roomList }, response => {
                if (!response.ok) {
                    onError(response.error || 'Không thể tham gia đồng bộ khóa ô điểm danh.');
                    updateState();
                    return;
                }
                (response.locks || []).forEach(lock => {
                    remoteLocks.set(keyFor({
                        yearId,
                        classId: Number(lock.classId),
                        studentId: Number(lock.studentId),
                        attendanceDate: lock.attendanceDate,
                        sessionType: lock.sessionType
                    }), lock.role);
                });
                ready = true;
                updateState();
            });
        };

        socket.on('connect', joinRooms);
        socket.on('disconnect', () => {
            ready = false;
            remoteLocks.clear();
            localOwners.clear();
            onError('Mất kết nối, khóa nhập điểm.');
            updateState();
        });
        socket.on('attendance_cell_locked', lock => {
            remoteLocks.set(keyFor({
                yearId: Number(lock.yearId),
                classId: Number(lock.classId),
                studentId: Number(lock.studentId),
                attendanceDate: lock.attendanceDate,
                sessionType: lock.sessionType
            }), lock.role);
            updateState();
        });
        socket.on('attendance_cell_unlocked', lock => {
            remoteLocks.delete(keyFor({
                yearId: Number(lock.yearId),
                classId: Number(lock.classId),
                studentId: Number(lock.studentId),
                attendanceDate: lock.attendanceDate,
                sessionType: lock.sessionType
            }));
            updateState();
        });
        if (socket.connected) joinRooms();

        const releaseAll = () => {
            [...localOwners.keys()].forEach(key => {
                const context = inputs
                    .map(input => getContext(input))
                    .find(candidate => keyFor(candidate) === key);
                if (context && ready && socket.connected) {
                    socket.emit('attendance_cell_unlock', context);
                }
            });
            localOwners.clear();
            updateState();
        };
        window.addEventListener('pagehide', releaseAll);
        window.addEventListener('beforeunload', releaseAll);

        const releaseLock = input => {
            const context = getContext(input);
            const key = keyFor(context);
            const owners = localOwners.get(key);
            if (!owners?.delete(input) || owners.size) return;
            localOwners.delete(key);
            if (ready && socket.connected) socket.emit('attendance_cell_unlock', context);
            updateState();
        };

        const releaseUnusedReservation = (input, key) => {
            const owners = localOwners.get(key);
            const anotherInputFocused = inputs.some(candidate => (
                document.activeElement === candidate && keyFor(getContext(candidate)) === key
            ));
            if (owners?.size || anotherInputFocused) return;
            localOwners.delete(key);
            if (ready && socket.connected) {
                socket.emit('attendance_cell_unlock', getContext(input));
            }
            updateState();
        };

        const acquire = async input => {
            const context = getContext(input);
            const key = keyFor(context);
            if (!ready || !socket.connected || remoteLocks.has(key)) return false;
            const generation = (focusGeneration.get(input) || 0) + 1;
            focusGeneration.set(input, generation);

            const existingOwners = localOwners.get(key);
            if (existingOwners?.size) {
                existingOwners.add(input);
                return true;
            }

            let operation = pending.get(key);
            if (!operation) {
                let resolveRequest;
                const promise = new Promise(resolve => { resolveRequest = resolve; });
                operation = { promise, resolve: resolveRequest };
                pending.set(key, operation);
                updateState();
                emitWithTimeout('attendance_cell_lock', context, response => {
                    if (pending.get(key) === operation) pending.delete(key);
                    if (response.ok && ready) {
                        if (!localOwners.has(key)) localOwners.set(key, new Set());
                        operation.resolve(true);
                    } else {
                        if (socket.connected) socket.emit('attendance_cell_unlock', context);
                        if (response.ownerRole) {
                            remoteLocks.set(key, response.ownerRole);
                        } else {
                            onError(response.error || 'Không thể khóa ô điểm danh lúc này.');
                        }
                        operation.resolve(false);
                    }
                    updateState();
                });
            }

            const acquired = await operation.promise;
            if (!acquired) return false;
            if (focusGeneration.get(input) !== generation || document.activeElement !== input) {
                releaseUnusedReservation(input, key);
                return false;
            }
            if (!localOwners.has(key)) localOwners.set(key, new Set());
            localOwners.get(key).add(input);
            updateState();
            return true;
        };

        return {
            acquire,
            releaseAll,
            release(input) {
                const key = keyFor(getContext(input));
                if (pending.has(key)) {
                    focusGeneration.set(input, (focusGeneration.get(input) || 0) + 1);
                    return;
                }
                releaseLock(input);
            },
            get ready() { return ready; },
            isPending: input => pending.has(keyFor(getContext(input))),
            isRemoteLocked: input => remoteLocks.has(keyFor(getContext(input))),
            isLocallyLocked: input => localOwners.get(keyFor(getContext(input)))?.has(input) || false
        };
    };
})();
