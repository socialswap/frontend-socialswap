import React, { useEffect, useRef, useState } from 'react';
import axiosInstance, { api } from '../../API/api';

const inputClass =
  'flex-1 min-w-0 bg-transparent border-none outline-none focus:ring-0 text-[15px] text-gray-900 dark:text-white placeholder-gray-400 py-3 px-2';
const fieldClass =
  'flex items-center rounded-xl border border-gray-200 dark:border-purple-900/50 bg-gray-50 dark:bg-[#231542] focus-within:border-purple-500 px-3';

const cleanInput = (value) => value.replace(/[^\d+\-\s]/g, '');

// Asks a signed-in user for the numbers our team calls and WhatsApps them on.
// Shown once after login until saved; "Skip for now" hides it until the next visit.
const ContactNumbersModal = ({ onSaved, onSkip }) => {
  const [mobile, setMobile] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [sameAsMobile, setSameAsMobile] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState({ field: '', message: '' });
  const mobileRef = useRef(null);

  useEffect(() => {
    mobileRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onSkip();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip]);

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!mobile.trim()) return setError({ field: 'mobile', message: 'Please enter your mobile number.' });
    if (!sameAsMobile && !whatsapp.trim()) return setError({ field: 'whatsapp', message: 'Please enter your WhatsApp number.' });

    setSaving(true);
    setError({ field: '', message: '' });
    try {
      const res = await axiosInstance.put(`${api}/profile/contact`, {
        mobile,
        whatsapp: sameAsMobile ? '' : whatsapp
      });
      if (res.data?.success) {
        window.dispatchEvent(new CustomEvent('profile:contact-updated', {
          detail: { mobile: res.data.mobile, whatsapp: res.data.whatsapp }
        }));
        onSaved();
      } else {
        setError({ field: res.data?.field || '', message: res.data?.message || 'Could not save your numbers.' });
      }
    } catch (err) {
      const data = err.response?.data || {};
      setError({ field: data.field || '', message: data.message || 'Could not save your numbers. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100000] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="contact-modal-title">
      <form
        onSubmit={save}
        className="w-full sm:max-w-md bg-white dark:bg-[#171127] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-100 dark:border-purple-900/40 p-6 sm:p-7"
      >
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#7C3AED] to-[#EC4899] flex items-center justify-center text-white mb-4">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.95.68l1.5 4.49a1 1 0 01-.5 1.21l-2.26 1.13a11.04 11.04 0 005.52 5.52l1.13-2.26a1 1 0 011.21-.5l4.49 1.5a1 1 0 01.68.95V19a2 2 0 01-2 2h-1C9.72 21 3 14.28 3 6V5z" /></svg>
        </div>
        <h2 id="contact-modal-title" className="text-xl font-bold text-gray-900 dark:text-white">Add your contact number</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1 mb-5">
          Our team uses it to reach you about your deals and enquiries. It is saved to your profile.
        </p>

        <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1.5" htmlFor="contact-mobile">Mobile number</label>
        <div className={`${fieldClass} ${error.field === 'mobile' ? '!border-red-500' : ''}`}>
          <span className="text-sm text-gray-500 dark:text-gray-400 pr-2 border-r border-gray-200 dark:border-purple-900/50">+91</span>
          <input
            id="contact-mobile"
            ref={mobileRef}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            maxLength={16}
            placeholder="10-digit mobile number"
            className={inputClass}
            value={mobile}
            onChange={(e) => setMobile(cleanInput(e.target.value))}
          />
        </div>

        <label className="flex items-center gap-2 mt-4 text-sm text-gray-700 dark:text-gray-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={sameAsMobile}
            onChange={(e) => setSameAsMobile(e.target.checked)}
            className="w-4 h-4 accent-[#7C3AED]"
          />
          My WhatsApp number is the same
        </label>

        {!sameAsMobile && (
          <div className="mt-3">
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1.5" htmlFor="contact-whatsapp">WhatsApp number</label>
            <div className={`${fieldClass} ${error.field === 'whatsapp' ? '!border-red-500' : ''}`}>
              <span className="text-[#25D366] pr-2 border-r border-gray-200 dark:border-purple-900/50" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.04 21.5a9.45 9.45 0 01-4.82-1.32l-.35-.2-3.58.94.96-3.49-.23-.36a9.44 9.44 0 01-1.45-5.04c0-5.22 4.25-9.47 9.48-9.47 2.53 0 4.91.99 6.7 2.78a9.42 9.42 0 012.77 6.7c0 5.22-4.25 9.46-9.47 9.46zm8.06-17.53A11.33 11.33 0 0012.04.63C5.76.63.65 5.74.65 12.02c0 2 .52 3.96 1.52 5.69L.55 23.6l6.04-1.58a11.36 11.36 0 005.44 1.39c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.05z" /></svg>
              </span>
              <input
                id="contact-whatsapp"
                type="tel"
                inputMode="tel"
                maxLength={16}
                placeholder="WhatsApp number"
                className={inputClass}
                value={whatsapp}
                onChange={(e) => setWhatsapp(cleanInput(e.target.value))}
              />
            </div>
          </div>
        )}

        {error.message && <p className="text-sm text-red-500 mt-3" role="alert">{error.message}</p>}

        <button
          type="submit"
          disabled={saving}
          className="w-full mt-6 py-3.5 rounded-xl bg-gradient-to-r from-[#7C3AED] to-[#A855F7] text-white font-bold text-sm shadow-md disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save number'}
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="w-full mt-2 py-2.5 text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
        >
          Skip for now
        </button>
      </form>
    </div>
  );
};

export default ContactNumbersModal;
