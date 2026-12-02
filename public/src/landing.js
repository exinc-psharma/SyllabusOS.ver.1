/** SyllabusOS Landing Page Interactive Script */
import { initAuth } from './auth.js';
import { loadHistoryList } from './api.js';
import { supabase, isRecoveryPending, clearRecoveryPending } from './supabase.js';
import { createAuthModal, createResetPasswordModal } from './components/authModal.js';
import { createProfileUI } from './components/profileUI.js';

// Global state for landing
const landingState = {
    uploadedPdfFile: null
};

// Initialize Auth for session persistence
initAuth();

// Preloader Handler with Fail-safe
const hidePreloader = () => {
    const preloader = document.getElementById('preloader');
    if (preloader && !preloader.classList.contains('hidden')) {
        preloader.classList.add('hidden');
    }
};

window.addEventListener('load', () => setTimeout(hidePreloader, 600));
// Force hide after 3.5s if load event hangs
setTimeout(hidePreloader, 3500);

// Cursor Glow Effect
document.addEventListener('DOMContentLoaded', () => {
    const glow = document.getElementById('cursor-glow');
    if (glow) {
        document.addEventListener('mousemove', (e) => {
            glow.style.left = e.clientX + 'px';
            glow.style.top = e.clientY + 'px';
        });
    }
});

// Scroll Reveal Logic
const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            entry.target.classList.add('visible');
        }
    });
}, {
    threshold: 0.1,
    rootMargin: '0px 0px -100px 0px'
});

document.addEventListener('DOMContentLoaded', async () => {
    // --- AUTH UI HANDLER ---
    const updateNavAuth = async () => {
        const { data: { session } } = await supabase.auth.getSession();
        const navLinks = document.querySelector('.nav-links');
        const ctaBtn = document.querySelector('.nav-cta');

        if (session) {
            if (ctaBtn) ctaBtn.style.display = 'none';
            // Check if profile already exists
            if (!document.querySelector('.profile-nav-wrap')) {
                const li = document.createElement('li');
                createProfileUI(li, session);
                navLinks.appendChild(li);
            }
        } else {
            if (ctaBtn) ctaBtn.style.display = 'inline-flex';
            const profile = document.querySelector('.profile-nav-wrap');
            if (profile) profile.remove();
        }
    };

    // Initial check
    updateNavAuth();
    if (isRecoveryPending) {
        clearRecoveryPending();
        createResetPasswordModal(() => { window.location.href = 'app.html'; });
    }

    // Listen for auth changes
    supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
            clearRecoveryPending();
            createResetPasswordModal(() => { window.location.href = 'app.html'; });
        }
        updateNavAuth();
    });

    const reveals = document.querySelectorAll('.reveal');
    reveals.forEach(el => revealObserver.observe(el));

    // Navbar Scroll Effect
    const navbar = document.getElementById('navbar');
    window.addEventListener('scroll', () => {
        if (navbar) {
            if (window.scrollY > 50) {
                navbar.classList.add('scrolled');
            } else {
                navbar.classList.remove('scrolled');
            }
        }
    });

    // --- NEW: Auth State Handler ---
    const handleGetStarted = async (e) => {
        if (e) e.preventDefault();
        const { data: { session } } = await supabase.auth.getSession();
        
        if (session) {
            window.location.href = 'app.html';
        } else {
            createAuthModal((session) => {
                if (session) window.location.href = 'app.html';
            });
        }
    };

    const getStartedBtns = document.querySelectorAll('a[href="app.html"], .nav-cta');
    getStartedBtns.forEach(btn => btn.onclick = handleGetStarted);

    // --- PDF HANDLING ---
    const pdfInput = document.getElementById('pdf-input');
    const pdfFilename = document.getElementById('pdf-filename');
    const uploadZone = document.getElementById('upload-zone');

    function handlePdf(file) {
        landingState.uploadedPdfFile = file;
        if (pdfFilename) {
            pdfFilename.textContent = `📄 ${file.name}`;
            pdfFilename.classList.remove('hidden');
        }
        // If user selects PDF, we might want to automatically trigger "Get Started" or just show feedback
    }

    if (pdfInput) {
        pdfInput.addEventListener('change', () => {
            if (pdfInput.files[0]) handlePdf(pdfInput.files[0]);
        });
    }

    if (uploadZone) {
        uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('dragover'); });
        uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
        uploadZone.addEventListener('drop', e => {
            e.preventDefault();
            uploadZone.classList.remove('dragover');
            const f = e.dataTransfer.files[0];
            if (f && f.type === 'application/pdf') handlePdf(f);
        });
    }

    // --- NEW: History Preview Logic ---
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
            const history = await loadHistoryList();
            const historyContainer = document.getElementById('history-preview');
            const historySection = document.getElementById('history-section');

            if (history && history.length > 0) {
                historySection.style.display = 'block';
                // Show only top 3
                const recent = history.slice(0, 3);
                historyContainer.innerHTML = recent.map(item => {
                    const dateRaw = item.savedAt || item.created_at || item.createdAt;
                    let dateDisplay = 'Recently';
                    if (dateRaw) {
                        const d = new Date(dateRaw);
                        dateDisplay = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear().toString().slice(-2)}`;
                    }
                    const metaParts = [
                        `${item.courseCount || 0} course(s)`,
                        `${item.credits || 0} cr`,
                        item.deliverableCount ? `${item.deliverableCount} milestone(s)` : ''
                    ].filter(Boolean).join(' · ');
                    return `
                    <div class="glass-card history-card reveal">
                        <div>
                            <div class="date">${dateDisplay}</div>
                            <h4>${item.name || 'Untitled Syllabus'}</h4>
                            <p style="font-size: 0.85rem; color: var(--text-muted);">${metaParts}</p>
                        </div>
                        <div class="actions">
                            <a href="app.html?id=${item.id}" class="btn btn-primary" style="padding: 8px 20px; font-size: 0.85rem;">Open</a>
                        </div>
                    </div>
                `;}).join('');
                
                // Observe newly added cards
                historyContainer.querySelectorAll('.reveal').forEach(el => revealObserver.observe(el));
            }
        }
    } catch (err) {
        console.error('Failed to load landing history:', err);
    }

    // --- NEW: Contact Form Logic ---
    const contactForm = document.getElementById('contact-form');
    if (contactForm) {
        contactForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const status = document.getElementById('form-status');
            const submitBtn = contactForm.querySelector('button');
            
            const name = contactForm.querySelector('input[type="text"]').value;
            const email = contactForm.querySelector('input[type="email"]').value;
            const message = contactForm.querySelector('textarea').value;

            submitBtn.disabled = true;
            submitBtn.innerText = 'Sending...';
            
            try {
                const response = await fetch('/api/contact', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, email, message })
                });

                const result = await response.json();
                
                if (response.ok) {
                    contactForm.reset();
                    status.innerText = 'Message sent successfully!';
                    status.style.color = '#10B981';
                    status.style.display = 'block';
                } else {
                    const msg = result.details ? result.details.map(d => d.msg).join(', ') : (result.error || 'Failed to send message');
                    throw new Error(msg);
                }
            } catch (err) {
                console.error('Contact Error:', err);
                status.innerText = err.message || 'ErrorMessage failed to send';
                status.style.color = '#EF4444';
                status.style.display = 'block';
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerText = 'Send Message';
                setTimeout(() => {
                    status.style.display = 'none';
                }, 5000);
            }
        });
    }
});

// Tilt Effect for Cards
document.addEventListener('mousemove', (e) => {
    const cards = document.querySelectorAll('.glass-card.reveal');
    const { clientX, clientY } = e;
    const { innerWidth, innerHeight } = window;

    cards.forEach(card => {
        const rect = card.getBoundingClientRect();
        // Only tilt if near the card to save performance
        const dx = clientX - (rect.left + rect.width / 2);
        const dy = clientY - (rect.top + rect.height / 2);
        const dist = Math.sqrt(dx*dx + dy*dy);

        if (dist < 400) {
            const xRotation = (dy / innerHeight) * 20;
            const yRotation = (dx / innerWidth) * -20;
            card.style.transform = `perspective(1000px) rotateX(${xRotation}deg) rotateY(${yRotation}deg) translateY(-8px)`;
        } else {
             card.style.transform = '';
        }
    });
});
