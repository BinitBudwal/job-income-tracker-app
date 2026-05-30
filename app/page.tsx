"use client";

import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabaseClient';
import { calculateRollingBiweekly, Shift } from '../lib/rolling-calc';
import { getTaxConfigForProvince, TaxConfig, TAX_CONFIG_2026 } from '../lib/tax-module';
import { offlineStore } from '../lib/sync-store';

interface Job {
  id: string;
  profile_id: string;
  job_name: string;
  hourly_rate: number;
  is_active: boolean;
}

interface UserProfile {
  id: string;
  alias: string;
  province: string;
}

export default function TrackerDashboard() {
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [activeTaxConfig, setActiveTaxConfig] = useState<TaxConfig>(TAX_CONFIG_2026);
  
  // Identity Modal state
  const [showIdentityModal, setShowIdentityModal] = useState<boolean>(false);
  const [aliasInput, setAliasInput] = useState<string>('');
  const [provinceSelect, setProvinceSelect] = useState<string>('Manitoba');
  const [identityError, setIdentityError] = useState<string>('');

  // Jobs state
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [showJobModal, setShowJobModal] = useState<boolean>(false);
  const [newJobName, setNewJobName] = useState<string>('');
  const [newJobRate, setNewJobRate] = useState<number>(18.00);

  // Shifts state
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [isClockedIn, setIsClockedIn] = useState<boolean>(false);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  
  // Manual Override state
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [overrideDate, setOverrideDate] = useState('');
  const [overrideInTime, setOverrideInTime] = useState('');
  const [overrideOutTime, setOverrideOutTime] = useState('');
  const [overrideBreak, setOverrideBreak] = useState(0);

  // Compute rolling biweekly stats based on active provincial tax config
  const stats = calculateRollingBiweekly(shifts, new Date(), activeTaxConfig);

  useEffect(() => {
    async function initSession() {
      if (typeof window !== 'undefined') {
        const savedProfile = localStorage.getItem('job_tracker_profile');
        if (savedProfile) {
          const profile = JSON.parse(savedProfile);
          setUserProfile(profile);
          await loadUserData(profile);
        } else {
          setShowIdentityModal(true);
        }
      }
    }
    initSession();
  }, []);
//Hey
  const loadUserData = async (profile: UserProfile) => {
    // 1. Set dynamic provincial tax config
    const taxConfig = getTaxConfigForProvince(profile.province);
    setActiveTaxConfig(taxConfig);

    // 2. Load Jobs (IndexedDB + Supabase fallback)
    let localJobs: Job[] = [];
    if (offlineStore) {
      const dbJobs = await offlineStore.getJobs(profile.id);
      localJobs = dbJobs.map(j => ({
        id: j.id,
        profile_id: j.profile_id,
        job_name: j.job_name,
        hourly_rate: Number(j.hourly_rate),
        is_active: j.is_active
      }));
    }

    try {
      if (navigator.onLine) {
        const { data: remoteJobs } = await supabase
          .from('jobs')
          .select('*')
          .eq('profile_id', profile.id);

        if (remoteJobs && remoteJobs.length > 0) {
          for (const rj of remoteJobs) {
            const exists = localJobs.some(lj => lj.id === rj.id);
            if (!exists && offlineStore) {
              await offlineStore.saveJob({
                id: rj.id,
                profile_id: rj.profile_id,
                job_name: rj.job_name,
                hourly_rate: Number(rj.hourly_rate),
                is_active: rj.is_active
              });
            }
          }
          if (offlineStore) {
            const dbJobs = await offlineStore.getJobs(profile.id);
            localJobs = dbJobs.map(j => ({
              id: j.id,
              profile_id: j.profile_id,
              job_name: j.job_name,
              hourly_rate: Number(j.hourly_rate),
              is_active: j.is_active
            }));
          }
        }
      }
    } catch (err) {
      console.warn("Offline or DB error when pulling jobs:", err);
    }

    if (localJobs.length === 0) {
      // Default initial job
      const defaultJob: Job = {
        id: crypto.randomUUID(),
        profile_id: profile.id,
        job_name: 'Overnight Audit - Hotel',
        hourly_rate: 22.50,
        is_active: true
      };
      if (offlineStore) {
        await offlineStore.saveJob(defaultJob);
      }
      localJobs = [defaultJob];
    }
    setJobs(localJobs);
    setSelectedJobId(localJobs[0].id);

    // 3. Load Shifts (IndexedDB + Supabase fallback)
    let localShifts: Shift[] = [];
    if (offlineStore) {
      const dbShifts = await offlineStore.getShifts(profile.id);
      localShifts = dbShifts.map(s => ({
        id: s.id,
        jobId: s.job_id,
        clockIn: new Date(s.clock_in),
        clockOut: s.clock_out ? new Date(s.clock_out) : null,
        breakDurationMinutes: s.break_duration_minutes,
        hourlyRate: localJobs.find(j => j.id === s.job_id)?.hourly_rate || 16.50
      }));
    }

    try {
      if (navigator.onLine) {
        const { data: remoteShifts } = await supabase
          .from('shifts')
          .select('*')
          .eq('profile_id', profile.id);

        if (remoteShifts && remoteShifts.length > 0) {
          for (const rs of remoteShifts) {
            const exists = localShifts.some(ls => ls.id === rs.id);
            if (!exists && offlineStore) {
              await offlineStore.saveShift({
                id: rs.id,
                profile_id: rs.profile_id,
                job_id: rs.job_id,
                clock_in: rs.clock_in,
                clock_out: rs.clock_out,
                break_duration_minutes: rs.break_duration_minutes,
                is_manual_override: rs.is_manual_override,
                notes: rs.notes
              });
            }
          }
          if (offlineStore) {
            const dbShifts = await offlineStore.getShifts(profile.id);
            localShifts = dbShifts.map(s => ({
              id: s.id,
              jobId: s.job_id,
              clockIn: new Date(s.clock_in),
              clockOut: s.clock_out ? new Date(s.clock_out) : null,
              breakDurationMinutes: s.break_duration_minutes,
              hourlyRate: localJobs.find(j => j.id === s.job_id)?.hourly_rate || 16.50
            }));
          }
        }
      }
    } catch (err) {
      console.warn("Offline or DB error when pulling shifts:", err);
    }

    // Sort shifts showing recent first
    localShifts.sort((a, b) => b.clockIn.getTime() - a.clockIn.getTime());
    setShifts(localShifts);

    // Sync status: find active clock-ins
    const active = localShifts.find(s => s.clockOut === null);
    if (active) {
      setActiveShift(active);
      setIsClockedIn(true);
    }
  };

  const handleIdentitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdentityError('');

    const sanitizedAlias = aliasInput.trim();
    if (sanitizedAlias.length < 2) {
      setIdentityError('User alias must be at least 2 characters.');
      return;
    }

    try {
      let profile: UserProfile | null = null;

      // 1. Try to find the profile locally or in Supabase
      if (offlineStore) {
        const cached = await offlineStore.getProfileByAlias(sanitizedAlias);
        if (cached) {
          profile = { id: cached.id, alias: cached.alias, province: cached.province };
        }
      }

      if (!profile && navigator.onLine) {
        const { data: remote } = await supabase
          .from('profiles')
          .select('*')
          .eq('alias', sanitizedAlias)
          .single();

        if (remote) {
          profile = { id: remote.id, alias: remote.alias, province: remote.province };
          // Cache locally
          if (offlineStore) {
            await offlineStore.saveProfile({
              id: remote.id,
              alias: remote.alias,
              province: remote.province
            });
          }
        }
      }

      // 2. If it is a completely new profile, create it
      if (!profile) {
        const newProfile: UserProfile = {
          id: crypto.randomUUID(),
          alias: sanitizedAlias,
          province: provinceSelect
        };
        if (offlineStore) {
          await offlineStore.saveProfile(newProfile);
        }
        profile = newProfile;
      }

      // Save to localStorage & state
      localStorage.setItem('job_tracker_profile', JSON.stringify(profile));
      setUserProfile(profile);
      setShowIdentityModal(false);
      await loadUserData(profile);

    } catch (err: any) {
      console.error(err);
      setIdentityError('An error occurred during sign-in. Please try again.');
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;

    const trimmedName = newJobName.trim();
    if (!trimmedName) return;

    const newJob: Job = {
      id: crypto.randomUUID(),
      profile_id: userProfile.id,
      job_name: trimmedName,
      hourly_rate: Number(newJobRate),
      is_active: true
    };

    if (offlineStore) {
      await offlineStore.saveJob(newJob);
    }

    const updatedJobs = [...jobs, newJob];
    setJobs(updatedJobs);
    setSelectedJobId(newJob.id);
    
    // Clean fields and close modal
    setNewJobName('');
    setNewJobRate(18.00);
    setShowJobModal(false);
  };

  const handleClockInOut = async () => {
    if (!userProfile) return;

    if (!isClockedIn) {
      // Clocking In
      const activeJob = jobs.find(j => j.id === selectedJobId);
      const newShift: Shift = {
        id: crypto.randomUUID(),
        jobId: selectedJobId,
        clockIn: new Date(),
        clockOut: null,
        breakDurationMinutes: 0,
        hourlyRate: activeJob?.hourly_rate || 15.00
      };

      if (offlineStore) {
        await offlineStore.saveShift({
          id: newShift.id,
          profile_id: userProfile.id,
          job_id: newShift.jobId,
          clock_in: newShift.clockIn.toISOString(),
          clock_out: null,
          break_duration_minutes: 0,
          is_manual_override: false
        });
      }

      setActiveShift(newShift);
      setShifts([newShift, ...shifts]);
      setIsClockedIn(true);
    } else if (activeShift) {
      // Clocking Out
      const completedShift: Shift = {
        ...activeShift,
        clockOut: new Date(),
        breakDurationMinutes: 30 // standard 30-minute break
      };

      if (offlineStore) {
        await offlineStore.saveShift({
          id: completedShift.id,
          profile_id: userProfile.id,
          job_id: completedShift.jobId,
          clock_in: completedShift.clockIn.toISOString(),
          clock_out: completedShift.clockOut!.toISOString(),
          break_duration_minutes: completedShift.breakDurationMinutes,
          is_manual_override: false
        });
      }

      setShifts(shifts.map(s => s.id === activeShift.id ? completedShift : s));
      setIsClockedIn(false);
      setActiveShift(null);
    }
  };

  const handleManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;

    const inDate = new Date(`${overrideDate}T${overrideInTime}`);
    let outDate = new Date(`${overrideDate}T${overrideOutTime}`);
    
    // Handle overnight shifts in manual override (Out time < In time means next day)
    if (outDate < inDate) {
      outDate.setDate(outDate.getDate() + 1);
    }

    const activeJob = jobs.find(j => j.id === selectedJobId);
    const manualShift: Shift = {
      id: crypto.randomUUID(),
      jobId: selectedJobId,
      clockIn: inDate,
      clockOut: outDate,
      breakDurationMinutes: overrideBreak,
      hourlyRate: activeJob?.hourly_rate || 15.00
    };

    if (offlineStore) {
      await offlineStore.saveShift({
        id: manualShift.id,
        profile_id: userProfile.id,
        job_id: manualShift.jobId,
        clock_in: manualShift.clockIn.toISOString(),
        clock_out: manualShift.clockOut!.toISOString(),
        break_duration_minutes: manualShift.breakDurationMinutes,
        is_manual_override: true
      });
    }

    setShifts([manualShift, ...shifts]);
    setShowOverrideModal(false);
  };

  const handleSignOut = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('job_tracker_profile');
      setUserProfile(null);
      setShifts([]);
      setJobs([]);
      setSelectedJobId('');
      setShowIdentityModal(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans p-6 md:p-12 relative">
      
      {/* HEADER SECTION */}
      <header className="max-w-6xl mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-12">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-indigo-400 font-semibold tracking-wider text-xs uppercase">OVERNIGHT SHIFT COMPANION</span>
            {userProfile && (
              <span className="px-2 py-0.5 bg-slate-900 border border-slate-800 rounded-md text-[10px] text-slate-400 font-medium">
                {userProfile.province} Tax Model
              </span>
            )}
          </div>
          <h1 className="text-4xl font-extrabold text-white tracking-tight mt-1">Job & Income Tracker</h1>
          {userProfile ? (
            <p className="text-slate-400 text-sm mt-2">
              Welcome back, <span className="text-white font-bold">{userProfile.alias}</span>! Fully custom progressive tax estimations
            </p>
          ) : (
            <p className="text-slate-400 text-sm mt-2">Flexible rolling income calculation & dynamic progressive tax deductions</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {userProfile && (
            <>
              <button 
                onClick={() => setShowJobModal(true)}
                className="px-4 py-2.5 bg-indigo-600/10 border border-indigo-500/20 hover:bg-indigo-600/20 text-indigo-400 font-medium rounded-xl transition duration-200 text-sm cursor-pointer"
              >
                Manage Jobs
              </button>
              <button 
                onClick={() => setShowOverrideModal(true)}
                className="px-4 py-2.5 bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 font-medium rounded-xl transition duration-200 text-sm cursor-pointer"
              >
                Manual Override
              </button>
              <button 
                onClick={handleSignOut}
                className="px-3.5 py-2.5 bg-rose-600/10 border border-rose-500/20 hover:bg-rose-600/20 text-rose-400 font-medium rounded-xl transition duration-200 text-sm cursor-pointer"
                title="Switch User Profile"
              >
                Sign Out
              </button>
            </>
          )}
          <div className="flex items-center gap-2 px-3 py-1 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-full text-xs font-semibold">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Sync Ready (Offline-first)
          </div>
        </div>
      </header>

      {/* CORE CONTENT LAYOUT */}
      <main className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* LEFT COLUMN: ACTIONS & ACTIVE CONTROL */}
        <section className="space-y-6">
          {/* Active Job Selector */}
          <div className="bg-slate-900/40 border border-slate-900 rounded-2xl p-6 backdrop-blur-xl">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">ACTIVE JOB PROFILE</label>
            {jobs.length === 0 ? (
              <div className="text-slate-500 text-xs py-2">Loading profiles...</div>
            ) : (
              <select
                value={selectedJobId}
                onChange={(e) => setSelectedJobId(e.target.value)}
                disabled={isClockedIn}
                className="w-full bg-slate-950 border border-slate-850 rounded-xl px-4 py-3 text-slate-200 focus:outline-none focus:border-indigo-500 transition disabled:opacity-50"
              >
                {jobs.map(j => (
                  <option key={j.id} value={j.id}>{j.job_name} (${j.hourly_rate.toFixed(2)}/hr)</option>
                ))}
              </select>
            )}
            <p className="text-[10px] text-slate-500 mt-3 italic">Change job or create new ones via "Manage Jobs".</p>
          </div>

          {/* Clock In / Out Controller */}
          <div className="bg-slate-900/40 border border-slate-900 rounded-2xl p-8 backdrop-blur-xl flex flex-col items-center justify-center text-center">
            <div className="mb-6">
              <div className={`h-16 w-16 rounded-full flex items-center justify-center text-2xl font-bold mb-3 mx-auto transition-all duration-300 ${isClockedIn ? 'bg-indigo-500/10 text-indigo-400 ring-4 ring-indigo-500/20' : 'bg-slate-850 text-slate-500'}`}>
                ⏱️
              </div>
              <span className="text-xs uppercase tracking-widest text-slate-500 font-bold">CURRENT STATUS</span>
              <p className="text-xl font-bold text-white mt-1">{isClockedIn ? 'ON THE CLOCK' : 'OFF DUTY'}</p>
            </div>
            
            <button
              onClick={handleClockInOut}
              className={`w-full py-4 px-6 rounded-2xl font-bold tracking-wide shadow-lg transition-all duration-300 transform active:scale-98 cursor-pointer ${isClockedIn ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-950/20' : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-950/20'}`}
            >
              {isClockedIn ? 'Clock Out' : 'Clock In'}
            </button>
          </div>
        </section>

        {/* MID & RIGHT COLUMNS: METRICS & CALCULATOR SUMMARY */}
        <section className="lg:col-span-2 space-y-6">
          {/* STATS OVERVIEW CARDS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Gross Estimate */}
            <div className="bg-gradient-to-br from-indigo-950/30 to-indigo-900/10 border border-indigo-950/50 rounded-2xl p-6 backdrop-blur-md">
              <span className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">14-Day Rolling Gross</span>
              <div className="text-4xl font-extrabold text-white mt-2">${stats.grossPay.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
              <div className="text-slate-400 text-sm mt-1">Based on <span className="text-slate-200 font-semibold">{stats.totalHours} hrs</span> worked</div>
            </div>

            {/* Net Estimate */}
            <div className="bg-gradient-to-br from-emerald-950/30 to-emerald-900/10 border border-emerald-950/50 rounded-2xl p-6 backdrop-blur-md">
              <span className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">Estimated Net Take-Home</span>
              <div className="text-4xl font-extrabold text-emerald-400 mt-2">${stats.netPay.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
              <div className="text-slate-400 text-sm mt-1">Deducted {userProfile?.province || 'Manitoba'} & Federal taxes</div>
            </div>
          </div>

          {/* DEDUCTIONS DETAIL PANEL */}
          <div className="bg-slate-900/40 border border-slate-900 rounded-2xl p-6 backdrop-blur-xl">
            <h3 className="text-lg font-bold text-white mb-6">Estimated Period Deductions</h3>
            <div className="space-y-4">
              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-400">Federal Tax (14.0% base)</span>
                <span className="font-semibold text-rose-400">-${stats.taxFederalEstimated}</span>
              </div>
              <div className="flex justify-between items-center text-sm border-b border-slate-850/50 pb-3">
                <span className="text-slate-400">{userProfile?.province || 'Manitoba'} Tax</span>
                <span className="font-semibold text-rose-400">-${stats.taxProvincialEstimated}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-400">CPP Employee Contribution (5.95%)</span>
                <span className="font-semibold text-rose-400">-${stats.cppEstimated}</span>
              </div>
              {stats.cpp2Estimated > 0 && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">CPP2 Contribution (4.00%)</span>
                  <span className="font-semibold text-rose-400">-${stats.cpp2Estimated}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-sm border-b border-slate-850/50 pb-3">
                <span className="text-slate-400">EI Employee Premium (1.63%)</span>
                <span className="font-semibold text-rose-400">-${stats.eiEstimated}</span>
              </div>
              <div className="flex justify-between items-center text-md font-bold pt-2">
                <span className="text-slate-200">Total Deductions</span>
                <span className="text-rose-400">-${(stats.grossPay - stats.netPay).toFixed(2)}</span>
              </div>
            </div>
          </div>

          {/* SHIFT LOGS */}
          <div className="bg-slate-900/40 border border-slate-900 rounded-2xl p-6 backdrop-blur-xl">
            <h3 className="text-lg font-bold text-white mb-6">Recent Shifts Log</h3>
            {shifts.length === 0 ? (
              <p className="text-slate-500 text-sm text-center py-6">No shifts recorded yet. Use the control panel to clock in or insert a manual override.</p>
            ) : (
              <div className="space-y-4 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
                {shifts.map((shift) => {
                  const job = jobs.find(j => j.id === shift.jobId);
                  const durationMs = shift.clockOut ? (new Date(shift.clockOut).getTime() - new Date(shift.clockIn).getTime()) : 0;
                  const durationHours = durationMs > 0 ? (durationMs / (1000 * 60 * 60)) - (shift.breakDurationMinutes / 60) : 0;
                  const earnings = durationHours * shift.hourlyRate;
                  
                  return (
                    <div key={shift.id} className="bg-slate-950/60 border border-slate-850/50 rounded-xl p-4 flex justify-between items-center text-sm transition hover:border-slate-800">
                      <div>
                        <div className="font-bold text-white">{job ? job.job_name : 'Unknown Job'}</div>
                        <div className="text-slate-400 text-xs mt-1">
                          {new Date(shift.clockIn).toLocaleDateString()} • {new Date(shift.clockIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 
                          {shift.clockOut ? ` - ${new Date(shift.clockOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' (Active)'}
                        </div>
                        {shift.breakDurationMinutes > 0 && (
                          <div className="text-slate-500 text-xs mt-0.5">Break: {shift.breakDurationMinutes} mins</div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-indigo-400">
                          {durationHours > 0 ? `+${durationHours.toFixed(2)} hrs` : 'Clocked In'}
                        </div>
                        {shift.clockOut && (
                          <div className="text-slate-400 text-xs font-semibold mt-1">
                            ${earnings.toFixed(2)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

      </main>

      {/* LIGHTWEIGHT IDENTITY MODAL */}
      {showIdentityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/95 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
            <div className="text-center mb-6">
              <span className="text-2xl">👤</span>
              <h3 className="text-xl font-bold text-white mt-3">Identity Entry</h3>
              <p className="text-slate-400 text-xs mt-1">Enter your alias to load your shifts or select a province to start fresh!</p>
            </div>
            
            <form onSubmit={handleIdentitySubmit} className="space-y-5">
              <div>
                <label className="block text-xs uppercase font-bold text-slate-400 mb-2">User Alias</label>
                <input 
                  type="text" 
                  value={aliasInput} 
                  onChange={(e) => setAliasInput(e.target.value)} 
                  required
                  placeholder="e.g. binit"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs uppercase font-bold text-slate-400 mb-2">Select Your Province (For New Profiles)</label>
                <select 
                  value={provinceSelect} 
                  onChange={(e) => setProvinceSelect(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="Manitoba">Manitoba (MB)</option>
                  <option value="Ontario">Ontario (ON)</option>
                  <option value="British Columbia">British Columbia (BC)</option>
                  <option value="Alberta">Alberta (AB)</option>
                  <option value="Quebec">Quebec (QC)</option>
                </select>
              </div>

              {identityError && (
                <div className="text-rose-400 text-xs font-semibold text-center mt-2">
                  ⚠️ {identityError}
                </div>
              )}

              <button 
                type="submit" 
                className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-500 font-bold rounded-xl text-white transition mt-6 cursor-pointer"
              >
                Access Dashboard
              </button>
            </form>
          </div>
        </div>
      )}

      {/* JOB MANAGEMENT MODAL */}
      {showJobModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-lg font-bold text-white">Manage Job Profiles</h3>
              <button onClick={() => setShowJobModal(false)} className="text-slate-400 hover:text-slate-200 cursor-pointer">✕</button>
            </div>

            {/* List of existing jobs */}
            <div className="space-y-3 mb-6 max-h-[200px] overflow-y-auto pr-1">
              <span className="block text-xs uppercase font-bold text-slate-400 mb-1">Current Job Profiles</span>
              {jobs.map((job) => (
                <div key={job.id} className="flex justify-between items-center bg-slate-950/60 border border-slate-850 rounded-xl p-3 text-sm">
                  <span className="font-semibold text-white">{job.job_name}</span>
                  <span className="text-indigo-400 font-bold">${job.hourly_rate.toFixed(2)}/hr</span>
                </div>
              ))}
            </div>

            <hr className="border-slate-800 my-4" />

            {/* Create New Job */}
            <form onSubmit={handleCreateJob} className="space-y-4">
              <span className="block text-xs uppercase font-bold text-slate-400">Add New Job Profile</span>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Job Name</label>
                <input 
                  type="text" 
                  value={newJobName} 
                  onChange={(e) => setNewJobName(e.target.value)} 
                  required
                  placeholder="e.g. Guest Services Clerk"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Hourly Wage ($)</label>
                <input 
                  type="number" 
                  step="0.01"
                  value={newJobRate} 
                  onChange={(e) => setNewJobRate(Number(e.target.value))} 
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button 
                type="submit" 
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 font-bold rounded-xl text-white transition mt-6 cursor-pointer"
              >
                Add Job Profile
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MANUAL OVERRIDE MODAL */}
      {showOverrideModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-lg font-bold text-white">Manual Override Entry</h3>
              <button onClick={() => setShowOverrideModal(false)} className="text-slate-400 hover:text-slate-200 cursor-pointer">✕</button>
            </div>
            <form onSubmit={handleManualOverride} className="space-y-4">
              <div>
                <label className="block text-xs uppercase font-bold text-slate-400 mb-2">Shift Date</label>
                <input 
                  type="date" 
                  value={overrideDate} 
                  onChange={(e) => setOverrideDate(e.target.value)} 
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs uppercase font-bold text-slate-400 mb-2">Clock In Time</label>
                  <input 
                    type="time" 
                    value={overrideInTime} 
                    onChange={(e) => setOverrideInTime(e.target.value)} 
                    required
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase font-bold text-slate-400 mb-2">Clock Out Time</label>
                  <input 
                    type="time" 
                    value={overrideOutTime} 
                    onChange={(e) => setOverrideOutTime(e.target.value)} 
                    required
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs uppercase font-bold text-slate-400 mb-2">Break Duration (Minutes)</label>
                <input 
                  type="number" 
                  value={overrideBreak} 
                  onChange={(e) => setOverrideBreak(Number(e.target.value))} 
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button 
                type="submit" 
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 font-bold rounded-xl text-white transition mt-6 cursor-pointer"
              >
                Insert Manual Shift
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
