import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { supabase } from './supabaseClient';

interface SyncQueueItem {
  id: string; // uuid
  action: 'insert' | 'update' | 'delete';
  type: 'profile' | 'job' | 'shift';
  payload: any;
  timestamp: number;
}

interface LocalTrackerDB extends DBSchema {
  shifts: {
    key: string;
    value: {
      id: string;
      profile_id: string;
      job_id: string;
      clock_in: string; // ISO string
      clock_out: string | null; // ISO string or null
      break_duration_minutes: number;
      is_manual_override: boolean;
      notes?: string;
      synced: boolean;
    };
  };
  jobs: {
    key: string;
    value: {
      id: string;
      profile_id: string;
      job_name: string;
      hourly_rate: number;
      is_active: boolean;
      synced: boolean;
    };
  };
  profiles: {
    key: string;
    value: {
      id: string;
      alias: string;
      province: string;
      synced: boolean;
    };
  };
  provincial_tax_rates: {
    key: string;
    value: {
      province: string;
      bpa: number;
      brackets: any[];
    };
  };
  sync_queue: {
    key: string;
    value: SyncQueueItem;
  };
}

class OfflineSyncStore {
  private db: Promise<IDBPDatabase<LocalTrackerDB>>;

  constructor() {
    this.db = openDB<LocalTrackerDB>('JobTrackerDB', 2, {
      upgrade(db, oldVersion, newVersion, transaction) {
        if (oldVersion < 1) {
          db.createObjectStore('shifts', { keyPath: 'id' });
          db.createObjectStore('sync_queue', { keyPath: 'id' });
        }
        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains('jobs')) {
            db.createObjectStore('jobs', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('profiles')) {
            db.createObjectStore('profiles', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('provincial_tax_rates')) {
            db.createObjectStore('provincial_tax_rates', { keyPath: 'province' });
          }
        }
      },
    });

    // Listen to online events to trigger background syncs
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.syncOnline());
    }
  }

  // --- PROFILES METHODS ---
  async saveProfile(profile: Omit<LocalTrackerDB['profiles']['value'], 'synced'>) {
    const db = await this.db;
    const fullProfile = { ...profile, synced: false };
    await db.put('profiles', fullProfile);

    await db.put('sync_queue', {
      id: profile.id,
      action: 'insert',
      type: 'profile',
      payload: fullProfile,
      timestamp: Date.now(),
    });

    if (navigator.onLine) {
      this.syncOnline();
    }
  }

  async getProfileByAlias(alias: string): Promise<LocalTrackerDB['profiles']['value'] | undefined> {
    const db = await this.db;
    const all = await db.getAll('profiles');
    return all.find(p => p.alias.toLowerCase() === alias.toLowerCase());
  }

  // --- JOBS METHODS ---
  async saveJob(job: Omit<LocalTrackerDB['jobs']['value'], 'synced'>) {
    const db = await this.db;
    const fullJob = { ...job, synced: false };
    await db.put('jobs', fullJob);

    await db.put('sync_queue', {
      id: job.id,
      action: 'insert',
      type: 'job',
      payload: fullJob,
      timestamp: Date.now(),
    });

    if (navigator.onLine) {
      this.syncOnline();
    }
  }

  async getJobs(profileId: string): Promise<LocalTrackerDB['jobs']['value'][]> {
    const db = await this.db;
    const all = await db.getAll('jobs');
    return all.filter(j => j.profile_id === profileId);
  }

  // --- SHIFTS METHODS ---
  async saveShift(shift: Omit<LocalTrackerDB['shifts']['value'], 'synced'>) {
    const db = await this.db;
    const fullShift = { ...shift, synced: false };
    await db.put('shifts', fullShift);

    await db.put('sync_queue', {
      id: shift.id,
      action: 'insert',
      type: 'shift',
      payload: fullShift,
      timestamp: Date.now(),
    });

    if (navigator.onLine) {
      this.syncOnline();
    }
  }

  async getShifts(profileId: string): Promise<LocalTrackerDB['shifts']['value'][]> {
    const db = await this.db;
    const all = await db.getAll('shifts');
    return all.filter(s => s.profile_id === profileId);
  }

  // --- TAX CONFIG CACHING ---
  async saveTaxRates(province: string, bpa: number, brackets: any[]) {
    const db = await this.db;
    await db.put('provincial_tax_rates', { province, bpa, brackets });
  }

  async getTaxRates(province: string): Promise<LocalTrackerDB['provincial_tax_rates']['value'] | undefined> {
    const db = await this.db;
    return db.get('provincial_tax_rates', province);
  }

  // --- ONLINE BACKGROUND SYNC ---
  async syncOnline() {
    const db = await this.db;
    const queue = await db.getAll('sync_queue');
    if (queue.length === 0) return;

    for (const item of queue) {
      try {
        let error = null;
        
        // Direct integration with Supabase JS SDK client
        if (item.type === 'profile') {
          const { error: profileError } = await supabase.from('profiles').upsert({
            id: item.payload.id,
            alias: item.payload.alias,
            province: item.payload.province
          });
          error = profileError;
        } else if (item.type === 'job') {
          const { error: jobError } = await supabase.from('jobs').upsert({
            id: item.payload.id,
            profile_id: item.payload.profile_id,
            job_name: item.payload.job_name,
            hourly_rate: item.payload.hourly_rate,
            is_active: item.payload.is_active
          });
          error = jobError;
        } else if (item.type === 'shift') {
          const { error: shiftError } = await supabase.from('shifts').upsert({
            id: item.payload.id,
            profile_id: item.payload.profile_id,
            job_id: item.payload.job_id,
            clock_in: item.payload.clock_in,
            clock_out: item.payload.clock_out,
            break_duration_minutes: item.payload.break_duration_minutes,
            is_manual_override: item.payload.is_manual_override,
            notes: item.payload.notes
          });
          error = shiftError;
        }

        if (!error) {
          // Update synced flag locally
          if (item.type === 'profile') {
            const profile = await db.get('profiles', item.id);
            if (profile) await db.put('profiles', { ...profile, synced: true });
          } else if (item.type === 'job') {
            const job = await db.get('jobs', item.id);
            if (job) await db.put('jobs', { ...job, synced: true });
          } else if (item.type === 'shift') {
            const shift = await db.get('shifts', item.id);
            if (shift) await db.put('shifts', { ...shift, synced: true });
          }

          // Remove from sync queue
          await db.delete('sync_queue', item.id);
        } else {
          console.error(`Sync error for ${item.type} ${item.id}:`, error.message);
          break; // Halt sync queue execution, will retry later
        }
      } catch (err) {
        console.error(`Background sync execution failed for ${item.type}:`, item.id, err);
        break;
      }
    }
  }
}

export const offlineStore = typeof window !== 'undefined' ? new OfflineSyncStore() : null;
