import { motion } from "framer-motion";
import { Link } from "wouter";
import { Search, Umbrella, Eye, Waves } from "lucide-react";
import aerialImg from "@assets/Aerial_1777816601975.jpg";
import beachImg from "@assets/Beach_1777816601977.jpg";
import balconImg from "@assets/Balcon_1777816601977.jpg";
import winterImg from "@assets/WideWinter_1777816601978.jpg";
import sunsetImg from "@assets/1146C8D0-D3D0-4422-B54F-0D998326620C_1_105_c_1777781795373.jpg";
import salleAMangerImg from "@assets/Salon_Salleamanger_1777816601977.jpg";

export default function Home() {
  return (
    <div className="w-full">
      {/* Hero Section */}
      <section className="relative min-h-[100svh] w-full flex flex-col items-center justify-center gap-8 px-4 pb-8 pt-28 sm:px-6 md:gap-12 md:pb-12 md:pt-32">
        <div className="absolute inset-0 z-0 overflow-hidden">
          <motion.img
            initial={{ scale: 1.05 }}
            animate={{ scale: 1 }}
            transition={{ duration: 1.5, ease: "easeOut" }}
            src={aerialImg}
            alt="Vue aérienne du Chalet St-Mathieu sur sa pointe privée du lac"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-black/40" />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent opacity-80" />
        </div>

        <div className="relative z-10 w-full min-w-0 max-w-4xl text-center text-white">
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.8 }}
            className="text-xs sm:text-sm md:text-base tracking-[0.2em] uppercase mb-6 text-white/80"
          >
            Saint-Mathieu-de-Rioux, Québec
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4, duration: 0.8 }}
            className="text-[clamp(2.25rem,10vw,3rem)] md:text-7xl lg:text-8xl font-serif font-medium mb-6 leading-tight drop-shadow-lg"
          >
            Sur la pointe,<br />face au lac
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.55, duration: 0.8 }}
            className="text-base sm:text-lg md:text-xl text-white/90 mb-8 md:mb-10 max-w-2xl mx-auto font-light"
          >
            L'unique chalet posé sur sa propre pointe du lac Saint-Mathieu, vue directe sur l'eau et plage de sable privée.
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.7, duration: 0.8 }}
          >
            <Link
              href="/chalet"
              className="inline-block bg-white text-primary px-8 py-4 text-sm tracking-wider uppercase hover:bg-white/90 transition-colors duration-300 shadow-xl"
              data-testid="link-discover-hero"
            >
              Découvrir le Chalet
            </Link>
          </motion.div>
        </div>

        {/* Frosted Glass Search Bar */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.9, duration: 0.8 }}
          className="relative z-20 w-full min-w-0 max-w-3xl"
        >
          <Link href="/calendrier" aria-label="Choisir les dates et les voyageurs" className="grid w-full min-w-0 grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] items-center backdrop-blur-md bg-black/25 border border-white/30 rounded-2xl sm:rounded-full shadow-2xl p-2 text-left [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <div className="min-w-0 px-4 sm:px-6 border-b sm:border-b-0 sm:border-r border-white/20 hover:bg-white/10 rounded-t-xl sm:rounded-t-none sm:rounded-l-full py-3 transition-colors">
              <div className="text-[10px] font-bold text-white mb-1 uppercase tracking-wider">Destination</div>
              <div className="text-sm text-white/90">Saint-Mathieu-de-Rioux</div>
            </div>
            <div className="min-w-0 px-4 sm:px-6 border-b sm:border-b-0 sm:border-r border-white/20 hover:bg-white/10 py-3 transition-colors">
              <div className="text-[10px] font-bold text-white mb-1 uppercase tracking-wider">Dates</div>
              <div className="text-sm text-white/90">Choisir les dates</div>
            </div>
            <div className="min-w-0 pl-4 sm:pl-6 pr-2 flex items-center justify-between gap-3 hover:bg-white/10 rounded-b-xl sm:rounded-b-none sm:rounded-r-full py-3 transition-colors">
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-white mb-1 uppercase tracking-wider">Voyageurs</div>
                <div className="text-sm text-white/90">Ajouter des voyageurs</div>
              </div>
              <div className="bg-primary text-white p-3 rounded-full hover:bg-primary/90 transition-colors shrink-0 shadow-lg" data-testid="button-search-hero">
                <Search className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>
          </Link>
        </motion.div>
      </section>

      {/* USP Highlights Strip */}
      <section className="bg-secondary/30 border-y border-border">
        <div className="container mx-auto max-w-6xl px-6 py-10 grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-4">
          {[
            { icon: <Eye className="w-7 h-7" />, title: "Sur la pointe", text: "Le seul chalet posé sur la pointe, vue directe et imprenable sur le lac." },
            { icon: <Umbrella className="w-7 h-7" />, title: "Plage privée", text: "Une plage de sable bien à vous, à quelques pas du balcon." },
            { icon: <Waves className="w-7 h-7" />, title: "Accès direct au lac", text: "Accès à l'eau, canots et kayaks. Plongez quand bon vous semble." },
          ].map((item, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.1 }}
              className="flex items-start gap-4 text-left"
            >
              <div className="text-primary shrink-0 mt-1">{item.icon}</div>
              <div>
                <div className="text-base font-serif text-primary mb-1">{item.title}</div>
                <p className="text-sm text-muted-foreground leading-relaxed">{item.text}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Intro Section */}
      <section className="py-24 md:py-32 px-6 bg-background">
        <div className="container mx-auto max-w-4xl text-center">
          <motion.h2
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-100px" }}
            transition={{ duration: 0.8 }}
            className="text-3xl md:text-5xl font-serif text-primary mb-8"
          >
            Le temps suspendu
          </motion.h2>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-100px" }}
            transition={{ duration: 0.8, delay: 0.2 }}
            className="text-lg md:text-xl text-muted-foreground leading-relaxed font-light"
          >
            Loin du bruit de la ville, le Chalet St-Mathieu offre une expérience de charme rustique, ancrée dans la nature québécoise. Pensez matins brumeux sur une eau calme, après-midis paresseux sur votre plage de sable, et couchers de soleil dorés depuis le balcon. Un monde surélevé et sans hâte.
          </motion.p>
        </div>
      </section>

      {/* Découvrez le chalet, gallery */}
      <section className="py-16 px-6 bg-background mb-16">
        <div className="container mx-auto max-w-6xl">
          <motion.h2
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className="text-3xl md:text-4xl font-serif text-primary mb-12 text-center"
          >
            Un emplacement comme nul autre
          </motion.h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { img: beachImg, title: "Votre plage privée" },
              { img: balconImg, title: "Le balcon, face au lac" },
              { img: winterImg, title: "Magique en toutes saisons" },
            ].map((item, idx) => (
              <motion.div
                key={idx}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.6, delay: idx * 0.1 }}
                className="rounded-2xl overflow-hidden aspect-square relative group"
              >
                <img src={item.img} alt={item.title} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" />
                <div className="absolute inset-0 bg-black/40 group-hover:bg-black/30 transition-colors duration-500" />
                <div className="absolute bottom-6 left-6 right-6">
                  <h3 className="text-white text-xl font-medium tracking-wide">{item.title}</h3>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Split Feature Section */}
      <section className="py-0">
        <div className="flex flex-col md:flex-row w-full">
          <motion.div
            initial={{ opacity: 0 }}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 1 }}
            className="w-full md:w-1/2 h-[50vh] md:h-[80vh]"
          >
            <img src={salleAMangerImg} alt="Salle à manger avec vue sur le lac" className="w-full h-full object-cover" />
          </motion.div>
          <div className="w-full min-w-0 md:w-1/2 bg-secondary flex items-center justify-center px-6 py-12 sm:p-12 lg:p-24">
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.8 }}
              className="w-full min-w-0 max-w-md"
            >
              <h3 className="text-2xl md:text-4xl font-serif text-primary mb-6">Charme authentique</h3>
              <p className="text-secondary-foreground/80 mb-8 leading-relaxed">
                Boiseries chaleureuses, grande table familiale, baies vitrées sur le lac. Le chalet conserve son âme québécoise tout en offrant le confort douillet, un cocon où l'on aime se rassembler après une journée au bord de l'eau.
              </p>
              <Link
                href="/chalet"
                className="inline-block border border-primary text-primary px-8 py-3 text-sm tracking-wider uppercase hover:bg-primary hover:text-white transition-colors duration-300"
                data-testid="link-discover-details"
              >
                Explorer les aménagements
              </Link>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Sunset photo strip */}
      <section className="relative h-[60vh] w-full overflow-hidden">
        <img src={sunsetImg} alt="Coucher de soleil sur le lac Saint-Mathieu" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-black/30" />
        <div className="absolute inset-0 flex items-center justify-center text-center px-6">
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8 }}
            className="text-white text-2xl md:text-4xl font-serif font-light max-w-3xl drop-shadow-lg"
          >
            « Chaque soir, le lac change de couleur. Chaque matin, il vous appartient. »
          </motion.p>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-32 px-6 bg-primary text-primary-foreground text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="container mx-auto max-w-2xl"
        >
          <h2 className="text-3xl md:text-5xl font-serif mb-8">Votre retraite vous attend</h2>
          <p className="text-primary-foreground/80 mb-10 text-lg">
            Vérifiez nos disponibilités et planifiez votre séjour au Chalet St-Mathieu.
          </p>
          <Link
            href="/calendrier"
            className="inline-block bg-white text-primary px-10 py-4 text-sm tracking-wider uppercase hover:bg-white/90 transition-colors duration-300"
            data-testid="link-book-cta"
          >
            Réserver
          </Link>
        </motion.div>
      </section>
    </div>
  );
}
