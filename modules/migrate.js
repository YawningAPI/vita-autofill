// One-time v3.x (AutoApplyMax) → v4.0 (Vita) storage migration.
// Idempotent: guarded by vitaMigratedV4 flag. Safe to call from popup and
// full page; whichever runs first wins. Old keys are kept as backup.

(function () {
  if (window.__vitaMigrate) return;
  window.__vitaMigrate = true;

  async function runVitaMigration() {
    try {
      const { vitaMigratedV4 = false } = await chrome.storage.local.get(['vitaMigratedV4']);
      if (vitaMigratedV4) return { ran: false };

      const report = { logs: false, crypto: false };

      // 1. Activity log key rename (backup retained).
      const { vitaLogs = null, aamLogs = null } = await chrome.storage.local.get(['vitaLogs', 'aamLogs']);
      if (!vitaLogs && Array.isArray(aamLogs) && aamLogs.length > 0) {
        await chrome.storage.local.set({ vitaLogs: aamLogs });
        report.logs = true;
      }

      // 2. API keys: re-encrypt legacy-salt entries to the new salt.
      if (typeof migrateCryptoSalt === 'function') {
        report.crypto = await migrateCryptoSalt();
      }

      await chrome.storage.local.set({ vitaMigratedV4: true });
      console.log('[Vita] Storage migration complete:', report);
      return { ran: true, ...report };
    } catch (e) {
      console.error('[Vita] Storage migration failed:', e.message);
      return { ran: false, error: e.message };
    }
  }

  Object.assign(window, { runVitaMigration });
})();
