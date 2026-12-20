window.downloadXlsx = async (url, payload, fallbackMessage) => {
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        let message = fallbackMessage;
        if (response.headers.get('content-type')?.includes('application/json')) {
            const data = await response.json();
            message = data.error || message;
        } else {
            message = (await response.text()) || message;
        }
        throw new Error(message);
    }

    if (!response.headers.get('content-type')?.includes(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )) {
        throw new Error(fallbackMessage);
    }

    const blob = await response.blob();
    if (!blob.size) throw new Error(fallbackMessage);
    const disposition = response.headers.get('content-disposition') || '';
    const fileName = disposition.match(/filename="([^"]+)"/i)?.[1] || 'export.xlsx';
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};
