import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { planConceptReveal } from "./planConceptReveal";
import { ConceptDetail } from "../components/ConceptDetail";
import { ConceptFormModal } from "../components/ConceptFormModal";

const ConceptGraphView = lazy(() =>
  import("../components/ConceptGraphView").then((m) => ({ default: m.ConceptGraphView }))
);
const SkillTreeView = lazy(() =>
  import("../components/SkillTreeView").then((m) => ({ default: m.SkillTreeView }))
);
import {
  ConceptGroupSections,
  type ConceptGroupSection,
  type ListViewMode
} from "../components/ConceptGroupSections";
import { GettingStartedGuidePage } from "../components/GettingStartedGuidePage";
import { SettingsPage } from "../components/SettingsPage";
import { useConcepts } from "../features/concepts/useConcepts";
import { getStorage } from "../storage";
import { conceptStatusList, type Concept, type ConceptInput, type ConceptStatus } from "../types/concept";
import type { ConceptMediaDraftItem } from "../types/media";
import { toConceptMediaCommitItems } from "../utils/conceptMediaDraft";
import { buildContextualCardSourceId } from "../utils/quizQuestionSource";
import { buildConceptByIdMap, buildConceptByTitleMap } from "../utils/conceptLookupMaps";
import { buildConceptPrerequisiteIndex } from "../utils/conceptPrerequisites";
import type { ConceptSaveOptions } from "../utils/conceptStatus";
import { loadDomainColorMap, saveDomainColorMap } from "../utils/domainColors";
import {
  buildConceptQuizStatsMap,
  conceptQuizStatsDisplayMapFromStats
} from "../utils/quiz/getConceptQuizStats";
import {
  buildConceptMasteryMap,
  projectConceptMasteryForConceptIds,
  refreshConceptMasteryFreshness
} from "../utils/mastery/getConceptMastery";
import { getConceptMasteryHistory } from "../utils/mastery/getConceptMasteryHistory";
import {
  conceptMatchesMasteryOverviewFilter,
  MASTERY_OVERVIEW_FILTER_OPTIONS,
  type MasteryOverviewFilter
} from "../utils/mastery/masteryPresentation";
import { computeConfusionPairs } from "../utils/quizStats";
import { measurePerfSpan } from "../perf/probe";
import { subscribeQuizLearningRevision } from "../storage/quizLearningRevision";
import { conceptIdSetKey, idsFromKey, useQuizLearningSnapshot } from "./useQuizLearningSnapshot";
import { ContextCardsScreen } from "../components/ContextCardsScreen";
import { VocabularyBookScreen } from "../components/VocabularyBookScreen";
import { OrnamentLine } from "../components/common/OrnamentLine";
import { LabNavDropdown } from "../components/LabNavDropdown";
import { LabPlaceholderPage } from "../components/LabPlaceholderPage";
import { ConceptGraphAnalysisPage } from "../components/ConceptGraphAnalysisPage";
import { ResearchReportPage } from "../components/ResearchReportPage";
import { QuizAnalysisDashboardPage } from "../components/QuizAnalysisDashboardPage";
import { QuizBuilderPage } from "../components/QuizBuilderPage";
import type { QuizCreateInitialState } from "../components/QuizCreateModal";
import { QuizLearningLogsPage } from "../components/QuizLearningLogsPage";
import { DataLabPage } from "../components/dataLab/DataLabPage";
import { QuizPlayPage } from "../components/QuizPlayPage";
import { type LabRoute, isLabRoute } from "../constants/labRoutes";
import {
  clearGraphSelectionIfDeleted,
  closeGraphDetail,
  isGraphDetailPanelVisible,
  selectGraphConcept
} from "./graphDetailUiState";
import { ConceptListPageLayout } from "./ConceptListPageLayout";
import { ConceptListWorkspaceLayout } from "./ConceptListWorkspaceLayout";
import { GraphWorkspaceLayout } from "./GraphWorkspaceLayout";

type Screen = "concepts" | "contexts" | "vocabulary" | "guide" | "settings" | LabRoute;
type ConceptMainTab = "list" | "graph" | "tree";

const statusLabelMap: Record<ConceptStatus, string> = {
  active: "稼働中",
  researching: "調査中",
  unclear: "未整理",
  draft: "下書き",
  archived: "保管"
};

const storage = getStorage();

const buildTagSections = (
  concepts: Concept[],
  type: "domain" | "research"
): ConceptGroupSection[] => {
  const bucket = new Map<string, Concept[]>();
  let unclassified: Concept[] = [];

  concepts.forEach((concept) => {
    const tags = type === "domain" ? concept.domainTags : concept.researchTags;
    if (tags.length === 0) {
      unclassified = [...unclassified, concept];
      return;
    }
    tags.forEach((tag) => {
      const current = bucket.get(tag) ?? [];
      bucket.set(tag, [...current, concept]);
    });
  });

  const sections: ConceptGroupSection[] = [...bucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "ja"))
    .map(([tag, groupedConcepts]) => ({
      key: `${type}-${tag}`,
      label: tag,
      concepts: groupedConcepts
    }));

  if (unclassified.length > 0) {
    sections.push({
      key: "unclassified",
      label: "未分類",
      concepts: unclassified
    });
  }

  return sections;
};

const DecorativeBackground = () => (
  <div className="fixed inset-0 pointer-events-none z-[1] overflow-hidden">
    <div className="absolute inset-0 bg-gradient-radial from-nordic-bgAlt via-nordic-bg to-nordic-muted opacity-90"></div>
    <div className="star-field absolute inset-0 opacity-20"></div>
    <div className="astral-chart absolute inset-0"></div>
    <div className="cathedral-frame cathedral-frame-left"></div>
    <div className="cathedral-frame cathedral-frame-right"></div>
    <div className="moon-emblem" aria-hidden="true">
      <div className="moon-ring moon-ring-outer"></div>
      <div className="moon-ring moon-ring-middle"></div>
      <div className="moon-ring moon-ring-inner"></div>
      <div className="moon-axis moon-axis-1"></div>
      <div className="moon-axis moon-axis-2"></div>
      <div className="moon-axis moon-axis-3"></div>
    </div>
  </div>
);

export const App = () => {
  const {
    concepts,
    visibleConcepts,
    debouncedSearchQuery,
    allDomainTags,
    allResearchTags,
    loading,
    reloadError,
    isStale,
    canMutateConcepts,
    query,
    setQuery,
    selectedDomainTags,
    setSelectedDomainTags,
    selectedResearchTags,
    setSelectedResearchTags,
    selectedStatuses,
    setSelectedStatuses,
    onlyFavorite,
    setOnlyFavorite,
    saveWithMediaDraft,
    remove,
    reload,
    toggleFavorite
  } = useConcepts();

  const [screen, setScreen] = useState<Screen>("concepts");
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [graphDetailOpen, setGraphDetailOpen] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingConcept, setEditingConcept] = useState<Concept | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<Concept | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [conceptMainTab, setConceptMainTab] = useState<ConceptMainTab>("list");
  const [listViewMode, setListViewMode] = useState<ListViewMode>("all");
  const [domainColorMap, setDomainColorMap] = useState<Record<string, string>>({});
  const [isFieldTagsExpanded, setIsFieldTagsExpanded] = useState(false);
  const [graphFiltersOpen, setGraphFiltersOpen] = useState(false);
  const [listDisplayLimit, setListDisplayLimit] = useState(100);
  const [masteryFilter, setMasteryFilter] = useState<MasteryOverviewFilter>("all");
  const [freshnessNow, setFreshnessNow] = useState(() => new Date());
  const conceptIds = useMemo(() => concepts.map((concept) => concept.id), [concepts]);
  const conceptIdsKey = useMemo(() => conceptIdSetKey(conceptIds), [conceptIds]);
  const {
    logs: quizAttemptLogs,
    logsStatus,
    questionsStatus,
    quizQuestionConceptIds,
    reloadLogs,
    reloadQuestions
  } = useQuizLearningSnapshot(conceptIds);
  const [quizCreateInitialState, setQuizCreateInitialState] = useState<QuizCreateInitialState | null>(
    null
  );
  const [analysisFocusConceptId, setAnalysisFocusConceptId] = useState<string | undefined>();
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const detailContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDomainColorMap(loadDomainColorMap());
  }, []);

  useEffect(() => {
    if (screen === "concepts") {
      setFreshnessNow(new Date());
    }
  }, [screen]);

  useEffect(() => {
    return subscribeQuizLearningRevision((change) => {
      if (change.logs) {
        setFreshnessNow(new Date());
      }
    });
  }, []);

  useEffect(() => {
    if (quizAttemptLogs) {
      setFreshnessNow(new Date());
    }
  }, [quizAttemptLogs]);

  useEffect(() => {
    setListDisplayLimit(100);
  }, [
    debouncedSearchQuery,
    selectedDomainTags,
    selectedResearchTags,
    selectedStatuses,
    onlyFavorite,
    listViewMode,
    masteryFilter
  ]);

  const conceptMap = useMemo(() => buildConceptByIdMap(concepts), [concepts]);
  const conceptTitleIndex = useMemo(() => buildConceptByTitleMap(concepts), [concepts]);
  const prerequisiteIndex = useMemo(() => buildConceptPrerequisiteIndex(concepts), [concepts]);
  const selectedConcept = selectedId ? conceptMap.get(selectedId) : undefined;
  const showGraphDetailPanel = isGraphDetailPanelVisible(Boolean(selectedConcept), graphDetailOpen);

  const masteryFromLogs = useMemo(() => {
    if (!quizAttemptLogs) {
      return null;
    }
    return measurePerfSpan("learning-model.bkt-mastery-map", () => buildConceptMasteryMap(quizAttemptLogs));
  }, [quizAttemptLogs]);

  const conceptMasteryMap = useMemo(() => {
    if (!masteryFromLogs) {
      return undefined;
    }
    return projectConceptMasteryForConceptIds(
      refreshConceptMasteryFreshness(masteryFromLogs, freshnessNow),
      idsFromKey(conceptIdsKey),
      { now: freshnessNow }
    );
  }, [masteryFromLogs, conceptIdsKey, freshnessNow]);

  const masteryFilteredConcepts = useMemo(
    () =>
      masteryFilter === "all"
        ? visibleConcepts
        : visibleConcepts.filter((concept) =>
            conceptMatchesMasteryOverviewFilter(conceptMasteryMap?.get(concept.id), masteryFilter)
          ),
    [visibleConcepts, masteryFilter, conceptMasteryMap]
  );

  const listSourceConcepts = useMemo(
    () => masteryFilteredConcepts.slice(0, listDisplayLimit),
    [masteryFilteredConcepts, listDisplayLimit]
  );

  const groupedSections = useMemo(() => {
    if (listViewMode === "all") {
      return [{ key: "all", label: "全体", concepts: listSourceConcepts }];
    }
    if (listViewMode === "domain") {
      return buildTagSections(listSourceConcepts, "domain");
    }
    return buildTagSections(listSourceConcepts, "research");
  }, [listViewMode, listSourceConcepts]);

  const conceptQuizStatsMap = useMemo(() => {
    if (!quizAttemptLogs) {
      return undefined;
    }
    return measurePerfSpan("learning-model.quiz-stats", () => buildConceptQuizStatsMap(quizAttemptLogs));
  }, [quizAttemptLogs]);

  const confusionPairs = useMemo(() => {
    if (!quizAttemptLogs) {
      return undefined;
    }
    return measurePerfSpan("learning-model.confusion-pairs", () => computeConfusionPairs(quizAttemptLogs));
  }, [quizAttemptLogs]);

  const confusionUniverseIds = useMemo(
    () => concepts.map((concept) => concept.id),
    [concepts]
  );

  const conceptQuizStatsText = useMemo(
    () =>
      conceptQuizStatsMap
        ? conceptQuizStatsDisplayMapFromStats(conceptQuizStatsMap, freshnessNow)
        : undefined,
    [conceptQuizStatsMap, freshnessNow]
  );

  const selectedConceptQuizStatsText = !selectedConcept || !conceptQuizStatsText
    ? undefined
    : conceptQuizStatsText.get(selectedConcept.id) ?? "未学習";

  const selectedConceptMastery = selectedConcept
    ? conceptMasteryMap?.get(selectedConcept.id)
    : undefined;

  const selectedConceptId = selectedConcept?.id;
  const selectedConceptMasteryHistory = useMemo(() => {
    if (!selectedConceptId || !quizAttemptLogs) {
      return undefined;
    }
    return getConceptMasteryHistory(quizAttemptLogs, selectedConceptId);
  }, [quizAttemptLogs, selectedConceptId]);

  const openCreate = () => {
    setEditingConcept(undefined);
    setModalOpen(true);
  };

  const openEdit = (concept: Concept) => {
    setEditingConcept(concept);
    setModalOpen(true);
  };

  const openQuizCreate = (state?: QuizCreateInitialState) => {
    setQuizCreateInitialState(state ?? null);
    setScreen("quiz-builder");
  };

  const conceptDetailActions = {
    onEdit: openEdit,
    onToggleFavorite: (concept: Concept) => {
      void toggleFavorite(concept).catch(() => {
        setFeedback("お気に入りの更新に失敗しました。時間をおいて再試行してください。");
      });
    },
    conceptQuizStatsText: selectedConceptQuizStatsText,
    conceptMastery: selectedConceptMastery,
    conceptMasteryMap,
    quizQuestionConceptIds: quizQuestionConceptIds ?? undefined,
    conceptMasteryHistory: selectedConceptMasteryHistory,
    onCreateQuizFromContextualCard: (conceptId: string, contextDefinitionId: string) => {
      openQuizCreate({
        sourceType: "contextualConceptCard",
        selectedContextualCardId: buildContextualCardSourceId(conceptId, contextDefinitionId)
      });
    }
  };

  const handleSubmit = async (
    payload: ConceptInput,
    options?: ConceptSaveOptions,
    mediaDraft: ConceptMediaDraftItem[] = []
  ) => {
    const media = toConceptMediaCommitItems(mediaDraft);
    if (editingConcept) {
      const updated = await saveWithMediaDraft(
        {
          mode: "edit",
          conceptId: editingConcept.id,
          input: payload,
          media
        },
        options
      );
      setSelectedId(editingConcept.id);
      return updated;
    }
    return await saveWithMediaDraft(
      {
        mode: "create",
        input: payload,
        media
      },
      options
    );
  };

  const handleSelect = (id: string) => {
    setSelectedId(id);
    setMobileDetail(true);

    requestAnimationFrame(() => {
      const selectedCard = cardRefs.current.get(id);
      const detailContainer = detailContainerRef.current;
      if (!selectedCard || !detailContainer) return;

      selectedCard.scrollIntoView({ behavior: 'smooth', block: 'center' });

      const cardRect = selectedCard.getBoundingClientRect();
      const detailRect = detailContainer.getBoundingClientRect();
      const relativeTop = cardRect.top - detailRect.top + detailContainer.scrollTop - 40;
      detailContainer.scrollTo({ top: Math.max(relativeTop, 0), behavior: 'smooth' });
    });
  };
  const applyGraphDetailUi = (next: { selectedId: string | undefined; graphDetailOpen: boolean }) => {
    setSelectedId(next.selectedId);
    setGraphDetailOpen(next.graphDetailOpen);
  };

  const handleGraphSelect = (id: string) => {
    applyGraphDetailUi(selectGraphConcept({ selectedId, graphDetailOpen }, id));
  };

  const revealConceptForNavigation = async (conceptId: string): Promise<boolean> => {
    const concept = conceptMap.get(conceptId) ?? (await storage.getConceptById(conceptId));
    if (!concept) {
      return false;
    }

    const plan = planConceptReveal(
      concept,
      {
        filters: {
          query,
          selectedDomainTags,
          selectedResearchTags,
          selectedStatuses,
          onlyFavorite
        },
        masteryFilter
      },
      conceptMasteryMap?.get(concept.id)
    );

    if (plan.filtersChanged) {
      setQuery(plan.nextFilters.query);
      setSelectedDomainTags(plan.nextFilters.selectedDomainTags);
      setSelectedResearchTags(plan.nextFilters.selectedResearchTags);
      setSelectedStatuses(plan.nextFilters.selectedStatuses);
      setOnlyFavorite(plan.nextFilters.onlyFavorite);
    }
    if (plan.masteryFilterChanged) {
      setMasteryFilter(plan.nextMasteryFilter);
    }
    if (plan.changed) {
      setFeedback("対象の概念を表示するためフィルタを解除しました。");
    }
    return true;
  };

  const openConceptInGraphFromAnalysis = async (conceptId: string) => {
    const revealed = await revealConceptForNavigation(conceptId);
    if (!revealed) {
      return;
    }
    setScreen("concepts");
    setConceptMainTab("graph");
    applyGraphDetailUi(selectGraphConcept({ selectedId, graphDetailOpen }, conceptId));
  };

  const openGraphAnalysisForConcept = (conceptId: string) => {
    setAnalysisFocusConceptId(conceptId);
    setScreen("concept-graph-analysis");
  };

  const handleRequestDelete = (concept: Concept) => {
    setDeleteTarget(concept);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting || !canMutateConcepts) {
      return;
    }
    setDeleting(true);
    try {
      await remove(deleteTarget.id);
      const nextGraphUi = clearGraphSelectionIfDeleted(
        { selectedId, graphDetailOpen },
        deleteTarget.id
      );
      applyGraphDetailUi(nextGraphUi);
      if (selectedId === deleteTarget.id) {
        setMobileDetail(false);
      }
      setDeleteTarget(undefined);
      setFeedback("概念を削除しました。");
    } catch {
      setFeedback("削除に失敗しました。時間をおいて再試行してください。");
    } finally {
      setDeleting(false);
    }
  };

  const handleChangeDomainColor = (tag: string, color: string) => {
    setDomainColorMap((prev) => {
      const next = { ...prev, [tag]: color };
      saveDomainColorMap(next);
      return next;
    });
  };

  const conceptToolbar = (
    <section
      data-testid="concept-list-toolbar"
      className={`relative z-10 rounded-xl border border-[rgba(110,140,155,0.2)] bg-[rgba(248,251,252,0.92)] ritual-altar ${
        conceptMainTab === "graph" ? "shrink-0 p-3" : "p-5"
      }`}
    >
      {logsStatus === "error" || questionsStatus === "error" ? (
        <div
          role="alert"
          data-testid="quiz-learning-reload-error"
          className="mb-3 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900"
        >
          <p>
            {logsStatus === "error" && questionsStatus === "error"
              ? "学習ログとクイズ問題を取得できませんでした。"
              : logsStatus === "error"
                ? "学習ログを取得できませんでした。"
                : "クイズ問題を取得できませんでした。"}
          </p>
          <p className="mt-1">
            {logsStatus === "ready" || questionsStatus === "ready"
              ? "取得できているデータは表示したままです。再試行に成功するまで、失敗した側は更新されません。"
              : "再試行してください。未取得のデータを空の学習結果としては扱いません。"}
          </p>
          <button
            type="button"
            className="mt-2 rounded-md border border-rose-400 bg-white px-3 py-1.5 text-sm text-rose-800"
            onClick={() => {
              if (logsStatus === "error") {
                void reloadLogs();
              }
              if (questionsStatus === "error") {
                void reloadQuestions();
              }
            }}
          >
            再試行
          </button>
        </div>
      ) : null}
      {logsStatus === "loading" || questionsStatus === "loading" ? (
        <p className="mb-3 text-sm text-celestial-textSub" data-testid="quiz-learning-loading">
          学習ログとクイズ問題を読み込み中...
        </p>
      ) : null}
      {reloadError ? (
        <div
          role="alert"
          data-testid="concept-reload-error"
          className="mb-3 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900"
        >
          {isStale ? (
            <>
              <p>概念データの再読み込みに失敗しました。</p>
              <p className="mt-1">
                表示中の内容は前回の読み込み成功時点のデータです。再読み込みに成功するまで保存・削除・お気に入り変更はできません。
              </p>
            </>
          ) : (
            <>
              <p>概念データを取得できませんでした。</p>
              <p className="mt-1">再読み込みを試してください。</p>
            </>
          )}
          <button
            type="button"
            className="mt-2 rounded-md border border-rose-400 bg-white px-3 py-1.5 text-sm text-rose-800 disabled:opacity-60"
            disabled={loading}
            onClick={() => void reload()}
          >
            {loading ? "再読み込み中..." : "再読み込み"}
          </button>
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-[1fr_auto_auto]">
        <div className="hud-search-wrap min-w-0">
          <input
            className="search-input"
            placeholder="タイトル・定義・解釈・分野タグ・研究テーマタグ・メモを検索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button
          className={`index-filter-toggle${onlyFavorite ? " index-filter-toggle--active" : ""}`}
          type="button"
          onClick={() => setOnlyFavorite((prev) => !prev)}
        >
          {onlyFavorite ? "お気に入りのみ" : "すべて"}
        </button>
        <button
          type="button"
          className="action-button px-4 py-3 text-sm"
          onClick={openCreate}
          disabled={!canMutateConcepts}
        >
          概念を追加
        </button>
      </div>
      <div className="hud-mode-strip mt-4 flex flex-wrap items-center gap-1">
        <span className="index-filter-label">表示:</span>
        {([
          ["list", "一覧表示"],
          ["graph", "グラフ表示"],
          ["tree", "ツリー表示"]
        ] as const).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setConceptMainTab(tab)}
            className={`index-filter-tab${conceptMainTab === tab ? " index-filter-tab--active" : ""}`}
          >
            {label}
          </button>
        ))}
        {conceptMainTab === "graph" && (
          <button
            type="button"
            onClick={() => setGraphFiltersOpen((prev) => !prev)}
            className={`index-filter-tab${graphFiltersOpen ? " index-filter-tab--active" : ""}`}
          >
            {graphFiltersOpen ? "フィルタを隠す" : "フィルタ"}
          </button>
        )}
      </div>
      {conceptMainTab === "list" && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="index-filter-label">表示モード:</span>
          {([
            ["all", "全体"],
            ["domain", "分野別"],
            ["research", "研究テーマ別"]
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setListViewMode(mode)}
              className={`index-filter-tab index-filter-tab--compact${listViewMode === mode ? " index-filter-tab--active" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {(conceptMainTab !== "graph" || graphFiltersOpen) && (
        <div className="hud-filter-stack mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            <span className="index-filter-label">分野タグ:</span>
            {!isFieldTagsExpanded && (
              <>
                {selectedDomainTags.length > 0 ? (
                  selectedDomainTags.map((tag) => (
                    <button
                      key={`domain-selected-${tag}`}
                      type="button"
                      onClick={() =>
                        setSelectedDomainTags((prev) =>
                          prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
                        )
                      }
                      className="index-filter-chip index-filter-chip--active"
                    >
                      {tag}
                    </button>
                  ))
                ) : (
                  <span className="index-filter-hint">全体</span>
                )}
                {allDomainTags.length > selectedDomainTags.length && (
                  <span className="index-filter-hint">
                    ほか {allDomainTags.length - selectedDomainTags.length} 件
                  </span>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => setIsFieldTagsExpanded((prev) => !prev)}
              className="index-filter-chip"
            >
              {isFieldTagsExpanded ? "畳む" : "展開"}
            </button>
          </div>
          {isFieldTagsExpanded && (
            <div className="flex flex-wrap items-center gap-1">
              {allDomainTags.length === 0 ? (
                <span className="index-filter-hint">未登録</span>
              ) : (
                allDomainTags.map((tag) => {
                  const active = selectedDomainTags.includes(tag);
                  return (
                    <button
                      key={`domain-${tag}`}
                      type="button"
                      onClick={() =>
                        setSelectedDomainTags((prev) =>
                          prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
                        )
                      }
                      className={`index-filter-chip${active ? " index-filter-chip--active" : ""}`}
                    >
                      {tag}
                    </button>
                  );
                })
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1">
            <span className="index-filter-label">研究テーマタグ:</span>
            {allResearchTags.length === 0 ? (
              <span className="index-filter-hint">未登録</span>
            ) : (
              allResearchTags.map((tag) => {
                const active = selectedResearchTags.includes(tag);
                return (
                  <button
                    key={`research-${tag}`}
                    type="button"
                    onClick={() =>
                      setSelectedResearchTags((prev) =>
                        prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
                      )
                    }
                    className={`index-filter-chip${active ? " index-filter-chip--active" : ""}`}
                  >
                    {tag}
                  </button>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <span className="index-filter-label">状態:</span>
            {conceptStatusList.map((status) => {
              const active = selectedStatuses.includes(status);
              return (
                <button
                  key={`status-${status}`}
                  type="button"
                  onClick={() =>
                    setSelectedStatuses((prev) =>
                      prev.includes(status) ? prev.filter((item) => item !== status) : [...prev, status]
                    )
                  }
                  className={`index-filter-chip${active ? " index-filter-chip--active" : ""}`}
                >
                  {statusLabelMap[status]}
                </button>
              );
            })}
          </div>

          {conceptMainTab !== "tree" && (
            <div
              className="flex flex-wrap items-center gap-1"
              data-testid="mastery-overview-filter"
            >
              <span className="index-filter-label">理解度:</span>
              {MASTERY_OVERVIEW_FILTER_OPTIONS.map(({ value, label }) => {
                const active = masteryFilter === value;
                return (
                  <button
                    key={`mastery-${value}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMasteryFilter(value)}
                    className={`index-filter-chip${active ? " index-filter-chip--active" : ""}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );

  const listWorkspace = loading ? (
    <p className="text-sm text-celestial-textSub">読み込み中...</p>
  ) : (
    <ConceptListWorkspaceLayout
      mobileDetail={mobileDetail}
      list={
        <>
          <ConceptGroupSections
            mode={listViewMode}
            sections={groupedSections}
            selectedId={selectedId}
            domainColorMap={domainColorMap}
            conceptQuizStatsText={conceptQuizStatsText}
            conceptMasteryMap={conceptMasteryMap}
            onSelect={handleSelect}
            cardRefs={cardRefs}
            searchQuery={debouncedSearchQuery}
            hasAnyConcepts={concepts.length > 0}
            onCreateConcept={openCreate}
            onOpenGuide={() => setScreen("guide")}
            createDisabled={!canMutateConcepts}
          />
          {masteryFilteredConcepts.length > listDisplayLimit && (
            <div className="mt-3 flex flex-col items-center gap-2 px-1">
              <p className="text-xs text-nordic-textSecondary">
                表示中 {Math.min(listDisplayLimit, masteryFilteredConcepts.length)} /{" "}
                {masteryFilteredConcepts.length} 件
              </p>
              <button
                type="button"
                className="index-text-button"
                onClick={() =>
                  setListDisplayLimit((n) => Math.min(n + 100, masteryFilteredConcepts.length))
                }
              >
                さらに表示（+100件）
              </button>
            </div>
          )}
        </>
      }
      detail={
        <>
          <div className="mb-2 block lg:hidden">
            <button className="index-text-button" type="button" onClick={() => setMobileDetail(false)}>
              一覧に戻る
            </button>
          </div>
          <ConceptDetail
            ref={detailContainerRef}
            concept={selectedConcept}
            conceptMap={conceptMap}
            domainColorMap={domainColorMap}
            prerequisiteIndex={prerequisiteIndex}
            {...conceptDetailActions}
            mutationDisabled={!canMutateConcepts}
            onRequestDelete={handleRequestDelete}
            deleting={deleting}
            onSelectRelated={(id) => {
              setSelectedId(id);
              setMobileDetail(true);
            }}
          />
        </>
      }
    />
  );

  return (
    <div className="app-background relative flex min-h-screen flex-col bg-nordic-bg text-celestial-textMain overflow-hidden">
      <div className="cyber-ambient" aria-hidden="true" />
      <DecorativeBackground />

      <header className="app-header-shell app-header relative z-30 overflow-visible">
        <div className="flex w-full items-center justify-between gap-3 px-3 py-2 sm:px-6 md:px-8">
          <div className="header-insignia hud-header-cluster min-w-0">
            <h1 className="text-xl font-semibold tracking-wider ritual-title">Concept Book App</h1>
            <p className="text-xs text-celestial-softGold ritual-subtitle">Et sted for tanker</p>
            <OrnamentLine variant="header" />
          </div>
          <nav className="header-nav-button-group shrink-0">
            <button
              className={`header-nav-button${
                screen === "concepts" ? " header-nav-button--active" : ""
              }`}
              onClick={() => setScreen("concepts")}
              type="button"
            >
              概念
            </button>
            <button
              className={`header-nav-button${
                screen === "contexts" ? " header-nav-button--active" : ""
              }`}
              onClick={() => setScreen("contexts")}
              type="button"
            >
              文脈
            </button>
            <button
              className={`header-nav-button${
                screen === "vocabulary" ? " header-nav-button--active" : ""
              }`}
              onClick={() => setScreen("vocabulary")}
              type="button"
            >
              単語帳
            </button>
            <LabNavDropdown
              screen={screen}
              isLabActive={isLabRoute(screen)}
              onNavigate={(route) => {
                if (route === "concept-graph-analysis") {
                  setAnalysisFocusConceptId(undefined);
                }
                setScreen(route);
              }}
            />
            <button
              className={`header-nav-button${
                screen === "settings" ? " header-nav-button--active" : ""
              }`}
              onClick={() => setScreen("settings")}
              type="button"
            >
              設定
            </button>
            <button
              className={`header-nav-button header-nav-button--compact${
                screen === "guide" ? " header-nav-button--active" : ""
              }`}
              onClick={() => setScreen("guide")}
              type="button"
              aria-label="ConceptBook の使い方"
              title="ConceptBook の使い方"
            >
              ?
            </button>
          </nav>
        </div>
      </header>

      {screen === "concepts" && conceptMainTab === "list" ? (
        <ConceptListPageLayout toolbar={conceptToolbar} workspace={listWorkspace} />
      ) : (
      <main
        className={
          screen === "concepts" && conceptMainTab === "graph"
            ? "relative z-10 flex min-h-0 flex-1 flex-col px-3 py-2 md:px-4"
            : screen === "concepts" && conceptMainTab === "tree"
              ? "relative z-10 w-full px-3 py-3 sm:px-6 md:px-8"
              : screen === "data-lab" || screen === "analysis-dashboard"
                ? "relative z-10 w-full min-w-0 py-4"
                : "relative z-10 mx-auto w-full min-w-0 max-w-7xl px-4 py-4"
        }
      >
        {screen === "guide" ? (
          <GettingStartedGuidePage
            onCreateConcept={openCreate}
            onOpenConceptList={() => {
              setScreen("concepts");
              setConceptMainTab("list");
            }}
            onOpenQuizBuilder={() => setScreen("quiz-builder")}
            onOpenQuizPlay={() => setScreen("quiz-play")}
            onOpenLearningLogs={() => setScreen("learning-logs")}
            onOpenDataLab={() => setScreen("data-lab")}
            onOpenSkillTree={() => {
              setScreen("concepts");
              setConceptMainTab("tree");
            }}
            onOpenResearchReport={() => setScreen("research-report")}
          />
        ) : screen === "settings" ? (
          <SettingsPage
            onImported={async () => {
              await reload();
              setDomainColorMap(loadDomainColorMap());
            }}
            domainTags={allDomainTags}
            domainColorMap={domainColorMap}
            onChangeDomainColor={handleChangeDomainColor}
          />
        ) : screen === "vocabulary" ? (
          <VocabularyBookScreen
            concepts={concepts}
            conceptsLoading={loading}
            conceptsError={reloadError}
            conceptMap={conceptMap}
            domainColorMap={domainColorMap}
            prerequisiteIndex={prerequisiteIndex}
            mutationDisabled={!canMutateConcepts}
            deleting={deleting}
            onEditConcept={openEdit}
            onToggleFavorite={(concept) => {
              void toggleFavorite(concept).catch(() => {
                setFeedback("お気に入りの更新に失敗しました。時間をおいて再試行してください。");
              });
            }}
            onRequestDelete={handleRequestDelete}
            onConceptsChanged={() => reload()}
            onCreateQuizFromContextCard={(contextCardId) => {
              openQuizCreate({
                sourceType: "contextCard",
                selectedContextCardId: contextCardId
              });
            }}
          />
        ) : screen === "contexts" ? (
          <ContextCardsScreen
            onNavigateToConcept={async (id) => {
              await reload();
              const revealed = await revealConceptForNavigation(id);
              if (!revealed) {
                return;
              }
              setScreen("concepts");
              setSelectedId(id);
              setMobileDetail(true);
            }}
            onCreateQuizFromContextCard={(contextCardId) => {
              openQuizCreate({
                sourceType: "contextCard",
                selectedContextCardId: contextCardId
              });
            }}
          />
        ) : isLabRoute(screen) ? (
          screen === "quiz-builder" ? (
            <QuizBuilderPage
              onBack={() => setScreen("concepts")}
              initialCreateState={quizCreateInitialState}
              onInitialCreateStateConsumed={() => setQuizCreateInitialState(null)}
            />
          ) : screen === "quiz-play" ? (
            <QuizPlayPage
              onBack={() => setScreen("concepts")}
              onGoToQuizBuilder={() => setScreen("quiz-builder")}
            />
          ) : screen === "analysis-dashboard" ? (
            <QuizAnalysisDashboardPage
              onBack={() => setScreen("concepts")}
              onGoToQuizPlay={() => setScreen("quiz-play")}
              onGoToLearningLogs={() => setScreen("learning-logs")}
              onOpenConcept={async (conceptId) => {
                const revealed = await revealConceptForNavigation(conceptId);
                if (!revealed) {
                  return;
                }
                setScreen("concepts");
                setConceptMainTab("list");
                setSelectedId(conceptId);
                setMobileDetail(true);
              }}
            />
          ) : screen === "learning-logs" ? (
            <QuizLearningLogsPage
              onBack={() => setScreen("concepts")}
              onGoToQuizPlay={() => setScreen("quiz-play")}
              onGoToAnalysisDashboard={() => setScreen("analysis-dashboard")}
            />
          ) : screen === "concept-graph-analysis" ? (
            <ConceptGraphAnalysisPage
              onBack={() => setScreen("concepts")}
              onOpenConceptInGraph={openConceptInGraphFromAnalysis}
              focusConceptId={analysisFocusConceptId}
            />
          ) : screen === "research-report" ? (
            <ResearchReportPage
              onBack={() => setScreen("concepts")}
              onGoToQuizPlay={() => setScreen("quiz-play")}
            />
          ) : screen === "data-lab" ? (
            <DataLabPage
              onBack={() => setScreen("concepts")}
              onGoToQuizPlay={() => setScreen("quiz-play")}
            />
          ) : (
            <LabPlaceholderPage route={screen} onBack={() => setScreen("concepts")} />
          )
        ) : (
          <div className={conceptMainTab === "graph" ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-4"}>
            {conceptToolbar}

            {loading ? (
              <p className="text-sm text-celestial-textSub">読み込み中...</p>
            ) : (
              <div className={conceptMainTab === "graph" ? "min-h-0 flex-1" : undefined}>
              <Suspense
                fallback={<p className="text-sm text-celestial-textSub">表示を読み込み中...</p>}
              >
                {conceptMainTab === "graph" ? (
                  <GraphWorkspaceLayout
                    detailOpen={showGraphDetailPanel}
                    graph={
                      <ConceptGraphView
                        concepts={masteryFilteredConcepts}
                        domainColorMap={domainColorMap}
                        selectedId={selectedId}
                        onSelectConcept={handleGraphSelect}
                        conceptQuizStatsMap={conceptQuizStatsMap}
                        conceptMasteryMap={conceptMasteryMap}
                        confusionPairs={confusionPairs}
                        confusionUniverseIds={confusionUniverseIds}
                      />
                    }
                    detail={
                      <>
                        <div className="mb-2 flex justify-end">
                          <button
                            type="button"
                            className="index-text-button"
                            onClick={() =>
                              applyGraphDetailUi(
                                closeGraphDetail({ selectedId, graphDetailOpen })
                              )
                            }
                          >
                            閉じる
                          </button>
                        </div>
                        <ConceptDetail
                          concept={selectedConcept}
                          conceptMap={conceptMap}
                          domainColorMap={domainColorMap}
                          prerequisiteIndex={prerequisiteIndex}
                          {...conceptDetailActions}
                          mutationDisabled={!canMutateConcepts}
                          onRequestDelete={handleRequestDelete}
                          deleting={deleting}
                          onSelectRelated={handleGraphSelect}
                          onOpenGraphAnalysis={openGraphAnalysisForConcept}
                        />
                      </>
                    }
                  />
                ) : (
                  <section className="grid gap-4 lg:gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(240px,1fr)]">
                    <div className="min-w-0">
                      <SkillTreeView
                        concepts={visibleConcepts}
                        domainColorMap={domainColorMap}
                        selectedId={selectedId}
                        onSelectConcept={handleGraphSelect}
                        onClearSelection={() => setSelectedId(undefined)}
                      />
                    </div>
                    <div className="min-w-0">
                      <ConceptDetail
                        concept={selectedConcept}
                        conceptMap={conceptMap}
                        domainColorMap={domainColorMap}
                        prerequisiteIndex={prerequisiteIndex}
                        {...conceptDetailActions}
                        mutationDisabled={!canMutateConcepts}
                        onRequestDelete={handleRequestDelete}
                        deleting={deleting}
                        onSelectRelated={(id) => {
                          setSelectedId(id);
                        }}
                      />
                    </div>
                  </section>
                )}
              </Suspense>
              </div>
            )}
          </div>
        )}
      </main>
      )}
      <ConceptFormModal
        open={modalOpen}
        mode={editingConcept ? "edit" : "create"}
        baseConcept={editingConcept}
        allConcepts={concepts}
        conceptTitleIndex={conceptTitleIndex}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSubmit}
        reloadConcepts={reload}
        mutationDisabled={!canMutateConcepts}
      />

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-nordic-navy/20 px-4">
          <div className="w-full max-w-md rounded-2xl border border-nordic-border bg-nordic-surface p-5 shadow-xl">
            <h3 className="text-base font-semibold text-nordic-textPrimary">この概念を削除しますか？</h3>
            <p className="mt-2 text-sm text-nordic-textSecondary">
              この操作は元に戻せません。
              <br />
              必要なら先に JSON エクスポートでバックアップしてください。
            </p>
            <p className="mt-2 rounded-md bg-nordic-section px-3 py-2 text-sm text-nordic-textPrimary">
              対象: {deleteTarget.title}
            </p>
            {!canMutateConcepts ? (
              <p className="mt-2 text-sm text-rose-700">
                概念データの再読み込みに成功するまで削除できません。
              </p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                className="rounded-md border border-nordic-border px-3 py-1.5 text-sm text-nordic-textPrimary disabled:opacity-60"
                onClick={() => setDeleteTarget(undefined)}
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={deleting || !canMutateConcepts}
                className="rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-sm text-rose-700 disabled:opacity-60"
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? "削除中..." : "削除"}
              </button>
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div className="fixed bottom-4 right-4 z-40 rounded-md border border-celestial-border bg-nordic-primary px-3 py-2 text-sm text-nordic-textPrimary shadow-quiet">
          <div className="flex items-center gap-2">
            <span>{feedback}</span>
            <button
              type="button"
              className="index-text-button text-xs"
              onClick={() => setFeedback(null)}
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
