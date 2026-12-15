(() => {
    const scoreForm = document.getElementById('discipline-score-form');
    const saveStatus = document.getElementById('discipline-save-status');
    const saveStatusText = document.getElementById('discipline-save-status-text');
    const collapsedStatus = document.getElementById('discipline-collapsed-status');

    if (scoreForm && saveStatus && saveStatusText) {
        const pendingSaves = new Map();
        const pendingScores = new Map();
        const saveTimers = new Map();
        const studentRows = [...scoreForm.querySelectorAll('[data-student-id][data-saved]')];
        const totalStudents = new Set(studentRows.map(row => row.dataset.studentId)).size;
        const savedStudents = new Set(studentRows
            .filter(row => row.dataset.saved === 'true')
            .map(row => row.dataset.studentId));
        const savedScores = new Map(studentRows.map(row => [
            row.dataset.studentId,
            row.dataset.saved === 'true' ? row.querySelector('.discipline-input')?.value.trim() ?? '' : null
        ]));
        const inputs = [...scoreForm.querySelectorAll('.discipline-input')];

        const updateStudentSaved = (studentId, saved) => {
            scoreForm.querySelectorAll('[data-student-id]').forEach(row => {
                if (row.dataset.studentId === studentId) row.dataset.saved = String(saved);
            });
            if (saved) savedStudents.add(studentId);
            else savedStudents.delete(studentId);
        };

        const setStatus = (text, saved) => {
            const isFullySaved = saved && savedStudents.size === totalStudents;
            saveStatus.classList.toggle('saved', isFullySaved);
            saveStatus.classList.toggle('unsaved', !isFullySaved);
            saveStatus.classList.toggle('discipline-save-status--saved', isFullySaved);
            saveStatus.classList.toggle('discipline-save-status--pending', !isFullySaved);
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

        // --- TÍCH HỢP WEBSOCKET CLIENT ---
        const classId = scoreForm.dataset.classId;
        const month = scoreForm.dataset.month;
        const socket = io();
        let lockManager;
        const updateInputAvailability = () => {
            inputs.forEach(input => {
                input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
                input.readOnly = lockManager?.isPending(input) || false;
            });
        };
        lockManager = window.createDisciplineCellLockManager({
            socket,
            inputs,
            yearId: scoreForm.dataset.yearId,
            onStateChange: updateInputAvailability,
            onError: message => setStatus(message, false)
        });
        updateInputAvailability();
        if (classId && month) {
            socket.emit('join_room', `class_${classId}_month_${month}`);
        }

        // Lắng nghe sự kiện điểm thay đổi từ server (do người khác hoặc tab khác sửa)
        socket.on('discipline_score_updated_scoped', data => {
            const { yearId, classId: updateClassId, month: updateMonth, studentId, newScore } = data;
            if (String(yearId) !== scoreForm.dataset.yearId
                || String(updateClassId) !== classId
                || String(updateMonth) !== month) return;
            const rows = [...scoreForm.querySelectorAll('[data-student-id]')]
                .filter(row => row.dataset.studentId === String(studentId));
            if (rows.length) {
                const savedScore = savedScores.get(String(studentId)) ?? '';
                savedScores.set(String(studentId), newScore);
                updateStudentSaved(String(studentId), newScore !== '');
                rows.forEach(row => {
                    const inputElem = row.querySelector('.discipline-input');
                    if (!inputElem || lockManager.isLocallyLocked(inputElem)
                        || inputElem.value.trim() !== savedScore) return;
                    inputElem.value = newScore;
                    inputElem.classList.add('bg-green-100', 'transition-colors');
                    setTimeout(() => inputElem.classList.remove('bg-green-100'), 1000);
                });
                setStatus('Đã đồng bộ', true);
            }
        });
        socket.on('score_import_completed', () => window.location.reload());
        // ---------------------------------

        const persistScore = input => {
            const row = input.closest('[data-student-id]');
            const studentId = row?.dataset.studentId;
            const rawScore = input.value.trim();
            if (!studentId) return Promise.resolve();

            const score = rawScore === '' ? null : Number(rawScore);
            if (score !== null && (!Number.isFinite(score) || score < 0 || score > 10)) {
                setStatus('Điểm phải từ 0 đến 10', false);
                const error = new Error('Điểm kỷ luật phải nằm trong khoảng từ 0 đến 10.');
                window.showAppToast(error.message, 'error');
                return Promise.reject(error);
            }

            if ((savedScores.get(studentId) ?? '') === rawScore) return Promise.resolve();
            if (pendingScores.get(studentId) === rawScore) {
                return pendingSaves.get(studentId) || Promise.resolve();
            }

            const previousSave = pendingSaves.get(studentId) || Promise.resolve();
            setStatus('Đang lưu...', false);
            let currentSave;
            currentSave = previousSave.catch(() => {}).then(async () => {
                const body = new URLSearchParams({
                    nien_khoa: scoreForm.dataset.yearId,
                    id_lop: classId,
                    thang: month,
                    id_tn: studentId,
                    diem: rawScore
                });
                const response = await fetch(scoreForm.dataset.saveUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || 'Không thể lưu điểm kỷ luật.');
                }
                savedScores.set(studentId, rawScore || null);
                updateStudentSaved(studentId, rawScore !== '');
            }).then(() => {
                if (pendingSaves.get(studentId) === currentSave) setStatus('Đã lưu', true);
            }).catch(error => {
                if (pendingSaves.get(studentId) === currentSave) {
                    setStatus(error.message || 'Lỗi lưu điểm kỷ luật', false);
                    window.showAppToast(error.message || 'Lỗi lưu điểm kỷ luật', 'error');
                }
                throw error;
            }).finally(() => {
                if (pendingSaves.get(studentId) === currentSave) {
                    pendingSaves.delete(studentId);
                    pendingScores.delete(studentId);
                }
            });
            pendingScores.set(studentId, rawScore);
            pendingSaves.set(studentId, currentSave);
            return currentSave;
        };

        inputs.forEach(input => {
            const syncResponsiveInput = () => {
                const studentId = input.closest('[data-student-id]')?.dataset.studentId;
                if (!studentId) return;
                scoreForm.querySelectorAll('[data-student-id]').forEach(row => {
                    if (row.dataset.studentId !== studentId) return;
                    const pairedInput = row.querySelector('.discipline-input');
                    if (pairedInput && pairedInput !== input) pairedInput.value = input.value;
                });
            };
            const scheduleSave = () => {
                syncResponsiveInput();
                const previousTimer = saveTimers.get(input);
                if (previousTimer) clearTimeout(previousTimer);
                saveTimers.set(input, setTimeout(() => {
                    saveTimers.delete(input);
                    persistScore(input).catch(() => {});
                }, 400));
            };
            input.addEventListener('focus', () => input.select());
            input.addEventListener('focus', async () => {
                const acquired = await lockManager.acquire(input);
                if (!acquired && document.activeElement === input) input.blur();
            });
            input.addEventListener('input', syncResponsiveInput);
            input.addEventListener('input', scheduleSave);
            input.addEventListener('change', () => {
                syncResponsiveInput();
                const timer = saveTimers.get(input);
                if (timer) clearTimeout(timer);
                saveTimers.delete(input);
                persistScore(input).catch(() => {});
            });
            input.addEventListener('blur', () => {
                const timer = saveTimers.get(input);
                if (timer) clearTimeout(timer);
                saveTimers.delete(input);
                persistScore(input).catch(() => {}).finally(() => lockManager.release(input));
            });
        });

        const flushAndWaitForSaves = async () => {
            for (const [input, timer] of saveTimers) {
                clearTimeout(timer);
                saveTimers.delete(input);
                persistScore(input).catch(() => {});
            }
            while (saveTimers.size || pendingSaves.size) {
                for (const [input, timer] of saveTimers) {
                    clearTimeout(timer);
                    saveTimers.delete(input);
                    persistScore(input).catch(() => {});
                }
                await Promise.all([...pendingSaves.values()]);
            }
        };

        const monthSelector = document.getElementById('discipline-month');
        monthSelector?.addEventListener('change', async () => {
            try {
                await flushAndWaitForSaves();
                monthSelector.form.submit();
            } catch (error) {
                setStatus(error.message || 'Không thể lưu điểm trước khi chuyển tháng.', false);
            }
        });

        scoreForm.addEventListener('submit', event => {
            event.preventDefault();
            flushAndWaitForSaves().catch(error => {
                setStatus(error.message || 'Không thể lưu điểm trước khi rời trang.', false);
            });
        });
    }

    const openButton = document.getElementById('export-discipline-year');
    const exportModal = document.getElementById('discipline-export-modal');
    const confirmButton = document.getElementById('confirm-discipline-export');
    if (!openButton || !exportModal || !confirmButton) return;

    exportModal.querySelectorAll('[data-close-discipline-export]').forEach(button => {
        button.addEventListener('click', () => exportModal.close());
    });
    openButton.addEventListener('click', () => exportModal.showModal());

    confirmButton.addEventListener('click', async () => {
        const classId = Number(openButton.dataset.classId);
        if (!Number.isInteger(classId) || classId < 1) {
            window.alert('Không xác định được lớp cần xuất.');
            return;
        }

        exportModal.close();
        confirmButton.disabled = true;
        try {
            await window.downloadXlsx(
                '/glv/ky-luat/export',
                { id_lop: classId },
                'Không thể xuất file điểm kỷ luật.'
            );
        } catch (error) {
            window.alert(error.message || 'Không thể xuất file điểm kỷ luật.');
        } finally {
            confirmButton.disabled = false;
        }
    });
})();