import { managementLinks, panelHref } from "@/lib/management-navigation";
import { UnreadBadge, useUnreadMessages } from "./unread-messages";
import React, { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X, User, ChevronDown } from "lucide-react";
import { useAuth } from "@/context/AuthContext";

const navLinks = [
  { href: "/", label: "Accueil" },
  { href: "/chalet", label: "Le Chalet" },
  { href: "/calendrier", label: "Calendrier" },
  { href: "/blogue", label: "Blogue" },
  { href: "/contact", label: "Contact" },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountOpen,setAccountOpen]=useState(false);
  const { isAuthenticated, user, logout } = useAuth();
  const unread = useUnreadMessages();

  const staffLinks = managementLinks(user);
  const personalLinks = user?.accountStatus === "approved"
    ? [["profil", "Mon profil"], ["securite", "Sécurité"], ["vie", "Vie du chalet"], ["reservations", "Mes réservations"]]
    : [["profil", "Mon inscription"]];
  const staffMenu = staffLinks.length > 0 && <div className="staff-menu">
    <p className="eyebrow">Administration</p>
    {staffLinks.map(link => <Link key={link.id} href={panelHref(link.id)} onClick={() => { setMobileMenuOpen(false); setAccountOpen(false); }}>
      <link.icon size={16} aria-hidden="true" />{link.label}
      {link.id === "messages" && <UnreadBadge count={unread} />}
    </Link>)}
  </div>;
  const isHome = location === "/";
  const isAuthPage = location === "/connexion" || location === "/inscription";
  const isDashboard = location === "/tableau-de-bord";

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 50);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false); setAccountOpen(false);
  }, [location]);

  if (isAuthPage) {
    return <>{children}</>;
  }

  const headerTransparent = isHome && !isScrolled && !mobileMenuOpen;
  const textColor = headerTransparent ? "text-white" : "text-foreground";
  const mutedColor = headerTransparent ? "text-white/70 hover:text-white" : "text-foreground/70 hover:text-foreground";

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background text-foreground font-sans">
      <header
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
          isScrolled || !isHome
            ? "bg-background/90 backdrop-blur-md shadow-sm py-4 border-b border-border/50"
            : "bg-transparent py-6"
        }`}
      >
        <div className="container mx-auto px-4 sm:px-6 md:px-12 flex items-center justify-between gap-3">
          <Link
            href="/"
            className={`min-w-0 text-xl sm:text-2xl leading-tight font-serif tracking-tight font-medium transition-colors ${textColor}`}
            data-testid="link-logo"
          >
            Chalet de la Pointe
          </Link>

          {/* Desktop Nav */}
          <nav className="hidden lg:flex items-center gap-7">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`text-sm tracking-wide uppercase transition-colors hover:opacity-100 ${
                  location === link.href
                    ? `${headerTransparent ? "text-white" : "text-primary"} opacity-100 font-medium`
                    : mutedColor
                }`}
                data-testid={`link-nav-${link.label.toLowerCase().replace(/\s+/g, "-")}`}
              >
                {link.label}
              </Link>
            ))}

            {isAuthenticated ? (
              <div className="relative" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setAccountOpen(false);}} onKeyDown={e=>{if(e.key==="Escape")setAccountOpen(false);}}>
              <button aria-expanded={accountOpen} className={"account-trigger "+textColor} onClick={()=>setAccountOpen(v=>!v)}><User size={15}/><span>{user?.name}</span><UnreadBadge count={unread}/><ChevronDown size={15}/></button>
              {accountOpen&&<div className="account-pop"><p className="eyebrow">Mon espace</p>{personalLinks.map(([id,label])=><Link key={id} onClick={()=>setAccountOpen(false)} href={"/tableau-de-bord?onglet="+id}>{label}</Link>)}{staffMenu}<button onClick={()=>{setAccountOpen(false);void logout();}}>Déconnexion</button></div>}</div>
            ) : (
              <Link
                href="/connexion"
                className={`text-sm tracking-widest uppercase border px-5 py-2 transition-colors ${
                  headerTransparent
                    ? "border-white/60 text-white hover:bg-white hover:text-primary"
                    : "border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground"
                }`}
                data-testid="link-nav-connexion"
              >
                Mon espace
              </Link>
            )}
          </nav>

          {/* Mobile toggle */}
          <button
            className={`lg:hidden shrink-0 p-2 -mr-2 inline-flex items-center gap-2 transition-colors ${headerTransparent ? "text-white" : "text-foreground"}`}
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            data-testid="button-mobile-menu"
            aria-label="Menu principal" aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
            <UnreadBadge count={unread} />
          </button>
        </div>
      </header>

      {/* Mobile Nav Overlay */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-background pt-20 px-6 pb-8 lg:hidden"
          >
            <nav aria-label="Navigation mobile" className="mobile-site-nav">
              {isAuthenticated && <div className="mobile-account-links">
                <Link href="/tableau-de-bord" className="font-semibold text-primary" onClick={() => setMobileMenuOpen(false)}>Mon espace · {user?.name}</Link>
                {user?.accountStatus === "approved" && <Link href="/tableau-de-bord?onglet=vie" onClick={() => setMobileMenuOpen(false)}>Vie du chalet</Link>}
                {staffMenu}
              </div>}
              {navLinks.map((link) => (
                <Link
                  key={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  href={link.href}
                  className={`text-2xl font-serif transition-colors ${
                    location === link.href ? "text-primary" : "text-foreground/80"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
              {!isAuthenticated && <Link href="/connexion" className="text-2xl font-serif">Connexion</Link>}
            </nav>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="flex-1 w-full min-w-0 flex flex-col">
        {children}
      </main>

      {!isDashboard && (
        <footer className="bg-primary text-primary-foreground py-12 md:py-16 mt-auto">
          <div className="container mx-auto px-6 md:px-12 grid grid-cols-1 md:grid-cols-3 gap-12">
            <div>
              <h3 className="font-serif text-xl mb-4">Chalet St-Mathieu</h3>
              <p className="text-primary-foreground/70 text-sm leading-relaxed max-w-xs">
                Une retraite rustique sur le Lac Saint-Mathieu dans les collines boisées du Québec. L'expérience d'un confort chaleureux où la nature a toute sa place.
              </p>
            </div>
            <div>
              <h4 className="font-medium mb-4 text-sm tracking-wider uppercase">Contact</h4>
              <address className="not-italic text-sm text-primary-foreground/70 flex flex-col gap-2">
                <p>Saint-Mathieu-de-Rioux</p>
                <p>Bas-Saint-Laurent, Québec</p>
                <p>Canada</p>
                <p className="mt-2 [overflow-wrap:anywhere]">reservations@chaletdelapointe.com</p>
              </address>
            </div>
            <div>
              <h4 className="font-medium mb-4 text-sm tracking-wider uppercase">Navigation</h4>
              <div className="flex flex-col gap-2 text-sm text-primary-foreground/70">
                {navLinks.map((link) => (
                  <Link key={link.href} href={link.href} className="hover:text-white transition-colors w-fit">
                    {link.label}
                  </Link>
                ))}
                {isAuthenticated && (
                  <Link href="/tableau-de-bord" className="hover:text-white transition-colors w-fit">
                    Mon espace
                  </Link>
                )}
              </div>
            </div>
          </div>
          <div className="container mx-auto px-6 md:px-12 mt-12 pt-8 border-t border-primary-foreground/10 text-xs text-primary-foreground/50 text-center md:text-left">
            &copy; {new Date().getFullYear()} ChaletDeLaPointe. Tous droits réservés.
          </div>
        </footer>
      )}
    </div>
  );
}
