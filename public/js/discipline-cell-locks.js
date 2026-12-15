(() => {
    const roles = ['glv', 'truong-khoi'];

    window.createDisciplineCellLockManager = ({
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
            month: Number(input.dataset.lockMonth),
            studentId: Number(input.dataset.lockStudentId)
        });
        const keyFor = context => `${context.yearId}:${context.classId}:${context.month}:${context.studentId}`;
        const roomFor = context => `discipline_${context.yearId}_${context.classId}_${context.month}`;
        const roomList = [...new Map(inputs.map(input => {
            const context = getContext(input);
            return [roomFor(context), {
                classId: context.classId,
                month: context.month
            }];
        })).values()];
        const yearId = Number(requestedYearId || inputs[0]?.dataset.lockYearId);
        let ready = false;

        const updateState = () => {
            inputs.forEach(input => {
                const role = remoteLocks.get(keyFor(getContext(input)));
                roles.forEach(lockRole => input.classList.toggle(`is-locked-by-${lockRole}`, role === lockRole));
                if (role) input.dataset.remoteLockRole = role;
                else delete input.dataset.remoteLockRole;
            });
            onStateChange({ ready });
        };

        const emitWithTimeout = (eventName, payload, callback) => {
            let settled = false;
            const timer = window.setTimeout(() => {
                if (settled) return;
                settled = true;
                callback({ ok: false, error: 'Hết thời gian chờ đồng bộ khóa điểm kỷ luật.' });
            }, 5000);
            socket.emit(eventName, payload, response => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                callback(response || { ok: false, error: 'Không nhận được xác nhận khóa điểm kỷ luật.' });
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
            emitWithTimeout('join_discipline_rooms', { yearId, rooms: roomList }, response => {
                if (!response.ok) {
                    onError(response.error || 'Không thể tham gia đồng bộ khóa điểm kỷ luật.');
                    updateState();
                    return;
                }
                (response.locks || []).forEach(lock => {
                    remoteLocks.set(keyFor({
                        yearId,
                        classId: Number(lock.classId),
                        month: Number(lock.month),
                        studentId: Number(lock.studentId)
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
        socket.on('discipline_cell_locked', lock => {
            remoteLocks.set(keyFor({
                yearId: Number(lock.yearId),
                classId: Number(lock.classId),
                month: Number(lock.month),
                studentId: Number(lock.studentId)
            }), lock.role);
            updateState();
        });
        socket.on('discipline_cell_unlocked', lock => {
            remoteLocks.delete(keyFor({
                yearId: Number(lock.yearId),
                classId: Number(lock.classId),
                month: Number(lock.month),
                studentId: Number(lock.studentId)
            }));
            updateState();
        });
        if (socket.connected) joinRooms();

        const releaseLock = input => {
            const context = getContext(input);
            const key = keyFor(context);
            const owners = localOwners.get(key);
            if (!owners?.delete(input) || owners.size) return;
            localOwners.delete(key);
            if (ready && socket.connected) socket.emit('discipline_cell_unlock', context);
            updateState();
        };

        const releaseUnusedReservation = (input, key) => {
            const owners = localOwners.get(key);
            const anotherInputFocused = inputs.some(candidate => (
                document.activeElement === candidate && keyFor(getContext(candidate)) === key
            ));
            if (owners?.size || anotherInputFocused) return;
            localOwners.delete(key);
            if (ready && socket.connected) socket.emit('discipline_cell_unlock', getContext(input));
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
                emitWithTimeout('discipline_cell_lock', context, response => {
                    if (pending.get(key) === operation) pending.delete(key);
                    if (response.ok && ready) {
                        if (!localOwners.has(key)) localOwners.set(key, new Set());
                        operation.resolve(true);
                    } else {
                        if (socket.connected) socket.emit('discipline_cell_unlock', context);
                        if (response.ownerRole) {
                            remoteLocks.set(key, response.ownerRole);
                        } else {
                            onError(response.error || 'Không thể khóa ô điểm kỷ luật lúc này.');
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
