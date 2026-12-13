import { $ } from '../util/dom.js';
import { createSaveBackup, importSaveBackup } from './save.js?v=profile-save-20261212';

/** In-browser player profile, manual save, and portable JSON backup controls. */
export class ProfilePanel {
  constructor({ save, vehicleCount, onSave, onImport }) {
    this.save = save;
    this.vehicleCount = vehicleCount;
    this.onSave = onSave;
    this.onImport = onImport;
    this.root = $('profile-panel');
    this.name = $('profile-name');
    this.callsign = $('profile-callsign');
    this.status = $('profile-status');
    this.file = $('profile-backup-file');

    $('profile-open').addEventListener('click', () => this.open());
    $('profile-close').addEventListener('click', () => this.close());
    $('profile-save').addEventListener('click', () => this.saveProfile());
    $('game-save-now').addEventListener('click', () => this.saveGame());
    $('profile-export').addEventListener('click', () => this.exportBackup());
    this.file.addEventListener('change', (event) => this.importFile(event));
    this.root.addEventListener('click', (event) => { if (event.target === this.root) this.close(); });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.root.classList.contains('open')) this.close();
    });
  }

  open() {
    this.name.value = this.save.profile?.name || '';
    this.callsign.value = this.save.profile?.callsign || '';
    this.status.textContent = 'Saved in this browser on this device.';
    this.root.classList.add('open');
    this.root.setAttribute('aria-hidden', 'false');
    this.name.focus();
  }

  close() {
    this.root.classList.remove('open');
    this.root.setAttribute('aria-hidden', 'true');
    this.name.blur();
  }

  get isOpen() { return this.root.classList.contains('open'); }

  saveProfile() {
    this.save.profile = {
      name: this.name.value.trim().slice(0, 32),
      callsign: this.callsign.value.trim().slice(0, 18),
    };
    const okay = this.onSave();
    this.status.textContent = okay ? 'Profile saved. Game progress is saved on this device too.' : 'Could not save: browser storage may be blocked or full.';
  }

  saveGame() {
    const okay = this.onSave();
    this.status.textContent = okay ? 'Progress saved: cash, vehicles, levels, map and current position.' : 'Could not save: browser storage may be blocked or full.';
  }

  exportBackup() {
    this.save.profile = {
      name: this.name.value.trim().slice(0, 32),
      callsign: this.callsign.value.trim().slice(0, 18),
    };
    this.onSave();
    const blob = new Blob([JSON.stringify(createSaveBackup(this.save), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'outback-haul-save.json';
    link.click();
    URL.revokeObjectURL(url);
    this.status.textContent = 'Backup file exported. Keep it somewhere safe to move progress to another browser or device.';
  }

  async importFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      importSaveBackup(this.save, backup, this.vehicleCount);
      this.onImport?.();
      this.status.textContent = 'Backup imported. Reloading the game…';
      window.location.reload();
    } catch (error) {
      this.status.textContent = error instanceof Error ? error.message : 'Could not read that backup file.';
    } finally {
      event.target.value = '';
    }
  }
}
