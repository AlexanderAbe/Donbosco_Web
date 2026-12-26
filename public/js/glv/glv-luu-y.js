(() => {
    const filterForm = document.getElementById('note-filter');
    const entryForm = document.getElementById('note-entry-form');
    if (!filterForm || !entryForm) return;

    const savedValues = new Map();
    const pendingSaves = new Map();
    const pendingValues = new Map();
    const saveTimers = new Map();
    const inputs = [...entryForm.querySelectorAll('[data-note-input]')];
    const socket = io();

    for (const input of inputs) {
        const studentId = input.dataset.studentId;
        if (savedValues.has(studentId)) continue;
        savedValues.set(studentId, input.value);
    }

    let lockManager;
    const updateInputAvailability = () => {
        inputs.forEach(input => {
            input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createNoteCellLockManager({
        socket,
        inputs,
        yearId: entryForm.dataset.yearId,
        onStateChange: updateInputAvailability,
        onError: message => window.showAppToast(message, 'error')
    });
    updateInputAvailability();

    const syncResponsiveInputs = (input, studentId) => {
        inputs.filter(item => item !== input && item.dataset.studentId === studentId)
            .forEach(item => { item.value = input.value; });
    };

    socket.on('note_updated_scoped', update => {
        if (String(update.yearId) !== entryForm.dataset.yearId
            || String(update.classId) !== entryForm.dataset.classId
            || String(update.month) !== entryForm.dataset.month) return;
        const studentId = String(update.studentId);
        const matchingInputs = inputs.filter(input => input.dataset.studentId === studentId);
        if (!matchingInputs.length || matchingInputs.some(input => lockManager.isLocallyLocked(input))) return;
        const savedValue = savedValues.get(studentId) ?? '';
        if (matchingInputs.some(input => input.value !== savedValue)) return;
        const content = String(update.newContent ?? '');
        matchingInputs.forEach(input => { input.value = content; });
        savedValues.set(studentId, content);
    });

    const persistNote = input => {
        const studentId = input.dataset.studentId;
        const content = input.value;
        if (!studentId || savedValues.get(studentId) === content) return Promise.resolve();
        if (pendingValues.get(studentId) === content) {
            return pendingSaves.get(studentId) || Promise.resolve();
        }

        const previousSave = pendingSaves.get(studentId) || Promise.resolve();
        let currentSave;
        currentSave = previousSave.catch(() => {}).then(async () => {
            const body = new URLSearchParams({
                nien_khoa: entryForm.dataset.yearId,
                id_lop: entryForm.dataset.classId,
                thang: entryForm.dataset.month,
                id_tn: studentId,
                noi_dung: content
            });
            const response = await fetch(entryForm.dataset.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body
            });
            let result;
            try {
                result = await response.json();
            } catch {
                throw new Error('Máy chủ trả về phản hồi không hợp lệ.');
            }
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu lưu ý.');
            }
            savedValues.set(studentId, content);
        }).catch(error => {
            if (pendingSaves.get(studentId) === currentSave) {
                window.showAppToast(error.message || 'Lỗi lưu lưu ý', 'error');
            }
            throw error;
        }).finally(() => {
            if (pendingSaves.get(studentId) === currentSave) {
                pendingSaves.delete(studentId);
                pendingValues.delete(studentId);
            }
        });

        pendingValues.set(studentId, content);
        pendingSaves.set(studentId, currentSave);
        return currentSave;
    };

    const scheduleSave = input => {
        const studentId = input.dataset.studentId;
        syncResponsiveInputs(input, studentId);
        const previousTimer = saveTimers.get(studentId);
        if (previousTimer) clearTimeout(previousTimer);
        saveTimers.set(studentId, setTimeout(() => {
            saveTimers.delete(studentId);
            persistNote(input).catch(() => {});
        }, 500));
    };

    const flushAndWaitForSaves = async () => {
        for (const [studentId, timer] of saveTimers) {
            clearTimeout(timer);
            saveTimers.delete(studentId);
            const input = inputs.find(item => item.dataset.studentId === studentId);
            if (input) persistNote(input);
        }
        while (saveTimers.size || pendingSaves.size) {
            for (const [studentId, timer] of saveTimers) {
                clearTimeout(timer);
                saveTimers.delete(studentId);
                const input = inputs.find(item => item.dataset.studentId === studentId);
                if (input) persistNote(input);
            }
            await Promise.all([...pendingSaves.values()]);
        }
    };

    inputs.forEach(input => {
        input.addEventListener('input', () => scheduleSave(input));
        input.addEventListener('focus', async () => {
            const acquired = await lockManager.acquire(input);
            if (!acquired && document.activeElement === input) input.blur();
        });
        input.addEventListener('blur', () => {
            const studentId = input.dataset.studentId;
            const timer = saveTimers.get(studentId);
            if (timer) clearTimeout(timer);
            saveTimers.delete(studentId);
            persistNote(input)
                .catch(() => {})
                .finally(() => lockManager.release(input))
                .catch(() => {});
        });
    });

    filterForm.addEventListener('change', () => filterForm.requestSubmit());
    filterForm.addEventListener('submit', event => {
        event.preventDefault();
        flushAndWaitForSaves()
            .then(() => HTMLFormElement.prototype.submit.call(filterForm))
            .catch(error => {
                window.showAppToast(error.message || 'Không thể lưu trước khi chuyển lớp hoặc tháng.', 'error');
            });
    });
})();
