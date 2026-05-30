async function withTimeout(promise, timeoutMs, onTimeout) {
  let timeoutHandle;
  try {
    const timeoutPromise = new Promise((resolve) => {
      timeoutHandle = setTimeout(() => {
        resolve(onTimeout());
      }, timeoutMs);
    });
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

module.exports = { withTimeout };
