/* Acacia Team Performance — configuration.
   Supabase: same project as Acacia Books (public "publishable" key, safe to ship in the browser). */
window.__SUPA_URL__ = "https://xglsampckermarjpczdf.supabase.co";
window.__SUPA_KEY__ = "sb_publishable_x-dPR7pzhvJgag9soW0I8w_yfKTmi6A";

/* Tailwind (CDN) theme extension */
tailwind.config = {
      theme: {
        extend: {
          fontFamily: {
            sans: ['var(--acacia-font-sans)', 'Plus Jakarta Sans', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
            display: ['var(--acacia-font-heading)', 'var(--acacia-font-sans)', 'Plus Jakarta Sans', 'Inter', 'sans-serif'],
          },
          colors: {
            canvas: '#F4F5F2',
            mint: '#8BE0B0',
            mintDeep: '#44B684',
            ink: '#141514',
          }
        }
      }
    };
