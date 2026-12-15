(() => {
    const form = document.getElementById('attendance-save-form');
    const saveStatus = document.getElementById('attendance-save-status');
    const saveStatusText = document.getElementById('attendance-save-status-text');
    const collapsedStatus = document.getElementById('attendance-collapsed-status');
    if (!form || !saveStatus || !saveStatusText) return;

    const pendingSaves = new Set();
    const studentSaves = new Map();
    const saveErrors = new Map();
    const studentRows = [...form.querySelectorAll('[data-student-id][data-saved]')];
    const totalStudents = new Set(studentRows.map(row => row.dataset.studentId)).size;
    const markRemainingButton = document.getElementById('mark-remaining-attendance');
    const markRemainingIcon = markRemainingButton?.querySelector('i');
    const markRemainingLabels = markRemainingButton?.querySelectorAll('[data-mark-remaining-label]');
    const pickerDialog = document.getElementById('attendance-picker-dialog');
    const pickerStudent = pickerDialog?.querySelector('[data-attendance-picker-student]');
    let activePickerRow = null;
    let markingRemaining = false;
    const savedStudents = new Set(studentRows
        .filter(row => row.dataset.saved === 'true')
        .map(row => row.dataset.studentId));
    const updateMarkRemainingButton = () => {
        if (!markRemainingButton) return;
        const hasUnmarkedStudents = studentRows.some(row =>
            row.dataset.saved !== 'true' && !studentSaves.has(row.dataset.studentId)
        );
        markRemainingButton.disabled = markingRemaining || !hasUnmarkedStudents;
    };
    const classId = form.dataset.classId;
    const yearId = form.dataset.yearId;
    const attendanceDate = form.dataset.attendanceDate;
    const sessionType = form.dataset.sessionType;
    const socket = io();
    const attendanceRoom = `attendance_${yearId}_${classId}_${attendanceDate}_${encodeURIComponent(sessionType)}`;
    const localAttendanceLocks = new Map();
    const remoteAttendanceLocks = new Map();

    const joinAttendanceRoom = () => {
        socket.emit('join_attendance_rooms', {
            yearId: Number(yearId),
            rooms: [{ classId: Number(classId), attendanceDate, sessionType }]
        }, response => {
            if (!response?.ok) {
                setStatus(response?.error || 'Không thể tham gia đồng bộ điểm danh.', false);
                return;
            }
            (response.locks || []).forEach(lock => {
                remoteAttendanceLocks.set(String(lock.studentId), lock.role);
            });
            updateAttendanceLockStates();
        });
    };

    const getAttendanceLockContext = row => ({
        yearId: Number(yearId),
        classId: Number(classId),
        studentId: Number(row.dataset.studentId),
        attendanceDate,
        sessionType
    });

    const getAttendanceLockKey = row => String(row.dataset.studentId);

    const updateAttendanceLockStates = () => {
        studentRows.forEach(row => {
            const key = getAttendanceLockKey(row);
            const remoteRole = remoteAttendanceLocks.get(key);
            const locallyLocked = localAttendanceLocks.has(key);
            const locked = Boolean(remoteRole && !locallyLocked);
            const lockTargets = [
                row.querySelector('.attendance-options'),
                ...row.querySelectorAll('[data-attendance-picker-trigger]')
            ].filter(Boolean);

            lockTargets.forEach(target => {
                target.classList.toggle('is-locked-by-glv', locked && remoteRole === 'glv');
                target.classList.toggle('is-locked-by-truong-khoi', locked && remoteRole === 'truong-khoi');
            });

            row.querySelectorAll('.attendance-options input[type="radio"]').forEach(input => {
                input.disabled = locked;
            });
            row.querySelectorAll('[data-attendance-picker-trigger]').forEach(button => {
                button.disabled = locked;
                button.title = locked
                    ? (remoteRole === 'truong-khoi'
                        ? 'Ô đang được trưởng khối chỉnh sửa.'
                        : 'Ô đang được giáo lý viên khác chỉnh sửa.')
                    : 'Chọn trạng thái điểm danh';
            });
        });
    };

    const acquireAttendanceLock = row => new Promise(resolve => {
        const key = getAttendanceLockKey(row);
        if (localAttendanceLocks.has(key)) {
            resolve(true);
            return;
        }
        if (remoteAttendanceLocks.has(key)) {
            resolve(false);
            return;
        }
        socket.emit('attendance_cell_lock', getAttendanceLockContext(row), response => {
            if (!response?.ok) {
                if (response?.ownerRole) {
                    remoteAttendanceLocks.set(key, response.ownerRole);
                } else {
                    setStatus(response?.error || 'Không thể khóa ô điểm danh.', false);
                }
                updateAttendanceLockStates();
                resolve(false);
                return;
            }
            localAttendanceLocks.set(key, true);
            updateAttendanceLockStates();
            resolve(true);
        });
    });

    const releaseAttendanceLock = row => {
        const key = getAttendanceLockKey(row);
        if (!localAttendanceLocks.has(key)) return;
        localAttendanceLocks.delete(key);
        socket.emit('attendance_cell_unlock', getAttendanceLockContext(row));
        updateAttendanceLockStates();
    };

    socket.on('connect', joinAttendanceRoom);
    if (socket.connected) joinAttendanceRoom();

    socket.on('attendance_cell_locked', lock => {
        const key = String(lock.studentId);
        if (lock.classId !== Number(classId) || lock.attendanceDate !== attendanceDate
            || lock.sessionType !== sessionType) return;
        remoteAttendanceLocks.set(key, lock.role);
        updateAttendanceLockStates();
    });

    socket.on('attendance_cell_unlocked', lock => {
        const key = String(lock.studentId);
        if (lock.classId !== Number(classId) || lock.attendanceDate !== attendanceDate
            || lock.sessionType !== sessionType) return;
        remoteAttendanceLocks.delete(key);
        updateAttendanceLockStates();
    });

    window.addEventListener('pagehide', () => {
        studentRows.forEach(releaseAttendanceLock);
    });

    updateMarkRemainingButton();
    const updateStudentSaved = (studentId, saved) => {
        form.querySelectorAll('[data-student-id]').forEach(row => {
            if (row.dataset.studentId === studentId) row.dataset.saved = String(saved);
        });
        if (saved) savedStudents.add(studentId);
        else savedStudents.delete(studentId);
        updateMarkRemainingButton();
    };
    const updatePickerLabel = row => {
        const selected = row.querySelector('.attendance-options input[type="radio"]:checked');
        const label = row.querySelector('[data-attendance-picker-label]');
        if (label) label.textContent = selected?.value || 'Chọn trạng thái';
    };
    const setStatus = (text, saved) => {
        const isFullySaved = saved && savedStudents.size === totalStudents;
        saveStatus.classList.toggle('is-saved', isFullySaved);
        saveStatus.classList.toggle('is-unsaved', !isFullySaved);
        saveStatus.querySelector('i').className = `fa-solid ${isFullySaved ? 'fa-circle-check' : 'fa-clock'}`;
        saveStatusText.textContent = `${text} · Đã lưu ${savedStudents.size}/${totalStudents}`;
        collapsedStatus.classList.toggle('border-emerald-200', isFullySaved);
        collapsedStatus.classList.toggle('bg-emerald-50', isFullySaved);
        collapsedStatus.classList.toggle('text-emerald-700', isFullySaved);
        collapsedStatus.classList.toggle('border-amber-200', !isFullySaved);
        collapsedStatus.classList.toggle('bg-amber-50', !isFullySaved);
        collapsedStatus.classList.toggle('text-amber-700', !isFullySaved);
        collapsedStatus.textContent = `${savedStudents.size}/${totalStudents}`;
        collapsedStatus.setAttribute('aria-label', `Đã lưu ${savedStudents.size} trên ${totalStudents}`);
    };

    socket.on('attendance_entry_updated', ({ studentId, status, saved, yearId: updateYearId, classId: updateClassId, attendanceDate: updateDate, sessionType: updateSessionType }) => {
        if (updateYearId && String(updateYearId) !== yearId) return;
        if (updateClassId && String(updateClassId) !== classId) return;
        if (updateDate && updateDate !== attendanceDate) return;
        if (updateSessionType && updateSessionType !== sessionType) return;

        const row = form.querySelector(`[data-student-id="${studentId}"]`);
        if (!row) return;

        const normalizedStudentId = String(studentId);
        updateStudentSaved(normalizedStudentId, saved);
        if (!studentSaves.has(normalizedStudentId)
            && !localAttendanceLocks.has(normalizedStudentId)
            && document.activeElement?.closest('[data-student-id]') !== row) {
            row.querySelectorAll('.attendance-options input[type="radio"]').forEach(input => {
                input.checked = input.value === status;
            });
            updatePickerLabel(row);
        }
        setStatus('Đã đồng bộ', true);
    });
    socket.on('score_import_completed', () => window.location.reload());

    form.querySelectorAll('.attendance-options input[type="radio"]').forEach(input => {
        input.addEventListener('focus', async () => {
            const row = input.closest('[data-student-id]');
            if (row) await acquireAttendanceLock(row);
        });
        input.addEventListener('change', () => {
            const row = input.closest('[data-student-id]');
            if (!row) return;
            acquireAttendanceLock(row).then(acquired => {
                if (!acquired) {
                    updatePickerLabel(row);
                    return;
                }
                saveAttendanceRadio(row, input);
            });
        });
        input.addEventListener('blur', () => {
            const row = input.closest('[data-student-id]');
            if (row) {
                window.setTimeout(() => {
                    if (!document.activeElement?.closest(`[data-student-id="${row.dataset.studentId}"]`)) {
                        releaseAttendanceLock(row);
                    }
                }, 0);
            }
        });
    });

    const saveAttendanceRadio = (row, input) => {
            updatePickerLabel(row);
            const studentId = row.dataset.studentId;
            const previousSave = studentSaves.get(studentId) || Promise.resolve();
            setStatus('Đang lưu...', false);

            let currentSave;
            currentSave = previousSave.catch(() => {}).then(async () => {
                const body = new URLSearchParams({
                    nien_khoa: form.dataset.yearId,
                    id_lop: form.dataset.classId,
                    id_tn: studentId,
                    loai_buoi: form.dataset.sessionType,
                    ngay_diem_danh: form.dataset.attendanceDate,
                    trang_thai: input.value
                });
                const response = await fetch(form.dataset.saveUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || 'Không thể lưu điểm danh.');
                }
                updateStudentSaved(studentId, true);
                if (studentSaves.get(studentId) === currentSave) {
                    saveErrors.delete(studentId);
                    setStatus('Đã lưu', true);
                }
            }).catch(error => {
                saveErrors.set(studentId, error);
                setStatus(error.message || 'Lỗi lưu điểm danh', false);
                throw error;
            }).finally(() => {
                pendingSaves.delete(currentSave);
                if (studentSaves.get(studentId) === currentSave) studentSaves.delete(studentId);
                updateMarkRemainingButton();
                releaseAttendanceLock(row);
            });

            currentSave.catch(() => {});
            studentSaves.set(studentId, currentSave);
            pendingSaves.add(currentSave);
            updateMarkRemainingButton();
    };

    markRemainingButton?.addEventListener('click', async () => {
        const rowsToMark = studentRows.filter(row =>
            row.dataset.saved !== 'true' && !studentSaves.has(row.dataset.studentId)
        );
        if (!rowsToMark.length) return;

        markingRemaining = true;
        markRemainingButton.setAttribute('aria-busy', 'true');
        markRemainingIcon.className = 'fa-solid fa-spinner fa-spin';
        markRemainingLabels.forEach(label => { label.textContent = 'Đang lưu...'; });
        updateMarkRemainingButton();
        try {
            rowsToMark.forEach(row => {
                const input = row.querySelector('.attendance-options input[type="radio"][value="Có mặt"]');
                if (!input) {
                    throw new Error('Không tìm thấy lựa chọn "Có mặt" cho một dòng điểm danh.');
                }
                input.checked = true;
                input.dispatchEvent(new Event('change', { bubbles: true }));
            });

            const results = await Promise.allSettled([...pendingSaves]);
            const failedSave = results.find(result => result.status === 'rejected');
            const error = failedSave?.reason || saveErrors.values().next().value;
            if (error) {
                setStatus(error.message || 'Không thể lưu điểm danh.', false);
            } else {
                setStatus('Đã lưu', true);
            }
        } finally {
            markingRemaining = false;
            markRemainingButton.setAttribute('aria-busy', 'false');
            markRemainingIcon.className = 'fa-solid fa-users';
            markRemainingLabels[0].textContent = 'Có mặt';
            markRemainingLabels[1].textContent = 'Đánh dấu có mặt';
            updateMarkRemainingButton();
        }
    });

    if (pickerDialog && pickerStudent) {
        form.querySelectorAll('[data-attendance-picker-trigger]').forEach(button => {
            button.addEventListener('click', async () => {
                activePickerRow = button.closest('[data-student-id]');
                if (!activePickerRow) return;
                const acquired = await acquireAttendanceLock(activePickerRow);
                if (!acquired) {
                    activePickerRow = null;
                    return;
                }
                pickerStudent.textContent = activePickerRow.querySelector('td strong')?.textContent.trim() || '';
                const currentStatus = activePickerRow.querySelector('.attendance-options input[type="radio"]:checked')?.value;
                pickerDialog.querySelectorAll('[data-attendance-picker-option]').forEach(option => {
                    const selected = option.dataset.value === currentStatus;
                    option.setAttribute('aria-pressed', String(selected));
                    option.querySelector('i')?.classList.toggle('invisible', !selected);
                    option.classList.toggle('border-slate-400', selected);
                    option.classList.toggle('bg-slate-50', selected);
                });
                pickerDialog.showModal();
            });
        });

        pickerDialog.querySelectorAll('[data-attendance-picker-option]').forEach(option => {
            option.addEventListener('click', () => {
                if (!activePickerRow) return;
                const input = [...activePickerRow.querySelectorAll('.attendance-options input[type="radio"]')]
                    .find(radio => radio.value === option.dataset.value);
                if (!input) {
                    throw new Error(`Không tìm thấy trạng thái điểm danh "${option.dataset.value}".`);
                }
                input.checked = true;
                input.dispatchEvent(new Event('change', { bubbles: true }));
                pickerDialog.close();
                activePickerRow = null;
            });
        });

        pickerDialog.querySelectorAll('[data-close-attendance-picker]').forEach(button => {
            button.addEventListener('click', () => {
                if (activePickerRow) releaseAttendanceLock(activePickerRow);
                pickerDialog.close();
            });
        });
        pickerDialog.addEventListener('click', event => {
            if (event.target === pickerDialog) {
                if (activePickerRow) releaseAttendanceLock(activePickerRow);
                pickerDialog.close();
            }
        });
        pickerDialog.addEventListener('close', () => {
            if (activePickerRow) releaseAttendanceLock(activePickerRow);
            activePickerRow = null;
        });
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
    });

    const filterForm = document.getElementById('attendance-filter');
    filterForm?.addEventListener('submit', event => {
        if (!pendingSaves.size && !saveErrors.size) return;
        event.preventDefault();
        Promise.all([...pendingSaves]).then(() => {
            if (saveErrors.size) {
                const error = saveErrors.values().next().value;
                setStatus(error.message || 'Không thể lưu điểm danh.', false);
                return;
            }
            filterForm.submit();
        }).catch(error => {
            setStatus(error.message || 'Không thể lưu điểm danh trước khi chuyển ngày hoặc lớp.', false);
        });
    });
})();

(() => {
    const exportButton = document.getElementById('export-monthly-attendance');
    const classSelect = document.getElementById('attendance-class');
    const exportModal = document.getElementById('attendance-export-modal');
    const monthSelect = document.getElementById('attendance-export-month');
    const confirmExportButton = document.getElementById('confirm-monthly-attendance-export');
    if (!exportButton || !classSelect || !exportModal || !monthSelect || !confirmExportButton) return;

    exportButton.addEventListener('click', () => exportModal.showModal());
    exportModal.querySelectorAll('[data-close-attendance-export]').forEach(button => {
        button.addEventListener('click', () => exportModal.close());
    });

    confirmExportButton.addEventListener('click', async () => {
        const classId = Number(classSelect.value);
        const month = Number(monthSelect.value);
        if (!Number.isInteger(classId) || classId < 1 || !Number.isInteger(month) || month < 1 || month > 12) {
            window.alert('Vui lòng chọn lớp và tháng hợp lệ trước khi xuất file.');
            return;
        }

        exportModal.close();
        confirmExportButton.disabled = true;
        try {
            await window.downloadXlsx(
                '/glv/diem-danh/export',
                { id_lop: classId, thang: month },
                'Không thể xuất file điểm danh.'
            );
        } catch (error) {
            window.alert(error.message || 'Không thể xuất file điểm danh.');
        } finally {
            confirmExportButton.disabled = false;
        }
    });
})();


(() => {
    const type = document.getElementById('attendance-type');
    const filter = document.getElementById('attendance-filter');
    const date = document.getElementById('attendance-date');
    const mobileDate = document.getElementById('attendance-date-mobile');
    const mobileType = document.getElementById('attendance-type-mobile');
    if (!filter || !type || !date || !mobileDate || !mobileType) return;

    const getSessionTypes = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return [];
        const [year, month, day] = value.split('-').map(Number);
        const weekday = new Date(year, month - 1, day).getDay();
        if (weekday === 2) return ['Lễ Thứ 3'];
        if (weekday === 4) return ['Lễ Thứ 5'];
        if (weekday === 0) return ['Lễ Chúa Nhật', 'Học Giáo Lý'];
        return [];
    };
    const updateTypeOptions = (select, value, preferredType) => {
        const sessionTypes = getSessionTypes(value);
        const selectedType = sessionTypes.includes(preferredType) ? preferredType : sessionTypes[0] || '';
        select.replaceChildren();
        if (!sessionTypes.length) {
            select.add(new Option('Ngày không đúng lịch', ''));
            return '';
        }
        sessionTypes.forEach(sessionType => {
            select.add(new Option(sessionType, sessionType, false, sessionType === selectedType));
        });
        return selectedType;
    };

    type.addEventListener('change', () => filter.requestSubmit());
    date.addEventListener('change', () => {
        updateTypeOptions(type, date.value, type.value);
        mobileDate.value = date.value;
        updateTypeOptions(mobileType, date.value, type.value);
        filter.requestSubmit();
    });
    mobileDate.addEventListener('change', () => {
        if (!mobileDate.value || !mobileDate.reportValidity()) return;
        const selectedType = updateTypeOptions(mobileType, mobileDate.value, mobileType.value);
        date.value = mobileDate.value;
        type.value = updateTypeOptions(type, date.value, selectedType);
        filter.requestSubmit();
    });
    mobileType.addEventListener('change', () => {
        date.value = mobileDate.value;
        type.value = updateTypeOptions(type, date.value, mobileType.value);
        filter.requestSubmit();
    });
})();
