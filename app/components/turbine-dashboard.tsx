'use client';

import { useState, useEffect } from 'react';
import { Sidebar } from './sidebar';
import { KPICards } from './kpi-cards';
import { RevisionTable } from './revision-table';
import { StockConflictSection } from './stock-conflict-section';
import { PlanRevisionModal } from './plan-revision-modal';
import { Loader2 } from 'lucide-react';

// ON IMPORTATION DE VOTRE PROPRE CLIENT SUPABASE EXISTANT
import { supabase } from '../lib/supabase';

export default function TurbineDashboard() {
  const [isPlanRevisionOpen, setIsPlanRevisionOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // États partagés pour alimenter les composants enfants
  const [revisions, setRevisions] = useState<any[]>([]);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const handleRefreshData = () => {
    setRefreshKey((prevKey) => prevKey + 1);
  };

  // Chargement centralisé et calcul en mémoire locale
  useEffect(() => {
    async function loadDashboardData() {
      try {
        setLoading(true);

        // 1. Récupérer le stock initial réel depuis situation_article
        const { data: stockData, error: stockError } = await supabase
          .from('situation_article')
          .select('code_gse, qtt_stock');
        if (stockError) throw stockError;

        // Création de la Map de stock virtuel en mémoire locale
        let virtualStockMap = new Map<string, number>();
        stockData?.forEach((item) => {
          if (item.code_gse) {
            virtualStockMap.set(
              String(item.code_gse).trim().toUpperCase(),
              Number(item.qtt_stock) || 0
            );
          }
        });

        // 2. Récupérer toutes les révisions planifiées non effectuées
        const { data: revisionsData, error: repError } = await supabase
          .from('tableau_revision')
          .select('*')
          .eq('effectue', false);
        if (repError) throw repError;

        // 3. Récupérer TOUS les PDR programmés associés
        const { data: allPdrData, error: pdrError } = await supabase
          .from('pdr_revisions_programmees')
          .select('*');
        if (pdrError) throw pdrError;

        // 4. Récupérer le catalogue général pour les descriptions du 2ème tableau
        const { data: catData, error: catErr } = await supabase
          .from('pdr_catalogue_general')
          .select('code_gse, code_np, description');
        if (catErr) throw catErr;

        if (!revisionsData || revisionsData.length === 0) {
          setRevisions([]);
          setCatalogue(catData || []);
          return;
        }

        // 5. Tri chronologique en mémoire
        const sortedRevisionsRaw = revisionsData.sort((a, b) => {
          if (!a.date_prevue) return 1;
          if (!b.date_prevue) return -1;
          return a.date_prevue.localeCompare(b.date_prevue);
        });

        const finalFormattedRevisions: any[] = [];

        // 6. Boucle en cascade pour calculer les manques et générer la structure de données locale
        for (const rev of sortedRevisionsRaw) {
          const revPdrs =
            allPdrData?.filter((p) => p.id_revision_planifiee === rev.id) || [];

          let sommeQuantiteAllouee = 0;
          let sommeQuantiteRequise = 0;
          let articlesManquantsCompteur = 0;
          const listeArticlesManquantsPourConflit: any[] = [];

          for (const pdr of revPdrs) {
            const codeGse = pdr.code_gse
              ? String(pdr.code_gse).trim().toUpperCase()
              : '';
            const currentVirtualStock = virtualStockMap.get(codeGse) || 0;
            const qttRequise = Number(pdr.qtt) || 0;

            const quantiteAllouee = Math.min(qttRequise, currentVirtualStock);
            const quantiteManquante = qttRequise - quantiteAllouee;

            if (quantiteManquante > 0) {
              articlesManquantsCompteur++;
              // On prépare la structure exacte attendue par StockConflictSection
              listeArticlesManquantsPourConflit.push({
                code_gse: codeGse,
                quantite_manquante: quantiteManquante,
              });
            }

            sommeQuantiteAllouee += quantiteAllouee;
            sommeQuantiteRequise += qttRequise;

            // Mise à jour du stock virtuel pour la révision chronologique suivante
            virtualStockMap.set(codeGse, currentVirtualStock - quantiteAllouee);
          }

          const percent =
            sommeQuantiteRequise > 0
              ? Math.round((sommeQuantiteAllouee / sommeQuantiteRequise) * 100)
              : 100;

          let logStatus: 'penurie' | 'faible' | 'correct' | 'optimal' =
            'penurie';
          if (percent > 0 && percent <= 30) logStatus = 'faible';
          else if (percent > 30 && percent < 100) logStatus = 'correct';
          else if (percent === 100) logStatus = 'optimal';

          finalFormattedRevisions.push({
            id: rev.id.toString(),
            turbine: rev.turbine,
            type: rev.type,
            date: rev.date_prevue || 'Non définie',
            date_prevue: rev.date_prevue, // Pour la cohérence du second tableau
            logisticsStatus: logStatus,
            articleManque: articlesManquantsCompteur,
            pdrProgress: { percent },
            articles_manquants: listeArticlesManquantsPourConflit, // Injecté directement en local !
          });
        }

        setRevisions(finalFormattedRevisions);
        setCatalogue(catData || []);
        setError(null);
      } catch (err: any) {
        console.error('Erreur Supabase de rafraîchissement global :', err);
        setError(err.message || 'Échec de la connexion réseau.');
      } finally {
        setLoading(false);
      }
    }

    loadDashboardData();
  }, [refreshKey]);

  return (
    <div className="flex h-screen bg-slate-900">
      {/* Sidebar */}
      <Sidebar onPlanRevision={() => setIsPlanRevisionOpen(true)} />

      {/* Main Content */}
      <main className="flex-1 overflow-auto md:ml-0">
        <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800">
          {/* Header */}
          <div className="sticky top-0 z-20 bg-slate-900/80 backdrop-blur-sm border-b border-slate-700/50">
            <div className="px-6 py-4 md:px-8 md:py-5 pt-16 md:pt-4">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="text-3xl font-bold text-white">
                    Dashboard Turbines
                  </h1>
                  <p className="text-sm text-slate-400 mt-1">
                    Suivi centralisé des révisions et gestion du stock PDR
                    (VORTEX)
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500 font-mono">
                    {new Date().toLocaleDateString('fr-FR', {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="p-6 md:p-8 space-y-8 pb-16">
            {/* KPI Section */}
            <section>
              <KPICards revisions={revisions} />
            </section>

            {loading ? (
              <div className="flex items-center justify-center p-12 text-slate-400 gap-2 bg-slate-900/50 rounded-xl border border-slate-800">
                <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
                <span>Synchronisation et calcul des tables en mémoire...</span>
              </div>
            ) : error ? (
              <div className="p-4 bg-red-500/10 border border-red-500/20 text-red-400 rounded-xl text-sm">
                Erreur réseau Supabase : {error}. Vérifiez votre connexion ou
                vos identifiants.
              </div>
            ) : (
              <>
                {/* Tableau du Haut : Révisions Planifiées */}
                <section>
                  <RevisionTable
                    revisions={revisions}
                    onRefresh={handleRefreshData}
                  />
                </section>

                {/* Tableau du Bas : Conflits de Stock parfaitement synchronisés */}
                <section>
                  <StockConflictSection
                    revisions={revisions}
                    catalogue={catalogue}
                  />
                </section>
              </>
            )}
          </div>
        </div>
      </main>

      {/* Plan Revision Modal */}
      <PlanRevisionModal
        isOpen={isPlanRevisionOpen}
        onClose={() => setIsPlanRevisionOpen(false)}
        onRefresh={handleRefreshData}
      />
    </div>
  );
}
