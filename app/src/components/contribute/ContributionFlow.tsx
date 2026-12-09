import { defineStepper } from "@stepperize/react";
import { ChevronRight } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Dispatch, SetStateAction } from "react";

import type {
  ContributionType,
  GuideContribution,
  ObjectiveContribution,
  ObjectiveGraphData,
  ObjectiveGraphNode,
  VariantContribution,
} from "@/types/contributions";

import { MobileStepProgress } from "@/components/contribute/MobileStepProgress";

import { SelectType } from "@/components/contribute/steps/SelectType";
import { GuideInfo } from "@/components/contribute/steps/guide/GuideInfo";
import { PreviewGuide } from "@/components/contribute/steps/guide/PreviewGuide";

import { VariantInfo } from "@/components/contribute/steps/variant/VariantInfo";
import { PreviewVariant } from "@/components/contribute/steps/variant/PreviewVariant";

import { ObjectiveDetails } from "@/components/contribute/steps/objective/ObjectiveDetails";
import { ObjectiveDesign } from "@/components/contribute/steps/objective/ObjectiveDesign";
import { OrderObjectiveGuides } from "@/components/contribute/steps/objective/OrderObjectiveGuides";
import { OrderTargetGuides } from "@/components/contribute/steps/objective/OrderTargetGuides";
import { PreviewObjective } from "@/components/contribute/steps/objective/PreviewObjective";
import { GuideRequestDetails } from "@/components/contribute/steps/GuideRequestDetails";

import {
  addGuideVariant,
  createGuide,
  getGuide,
  listGuides,
} from "@/lib/api/guides";
import { listSubjects } from "@/lib/api/subjects";
import { flows, typeStep } from "@/lib/contributionFlow";
import { uploadMedia } from "@/lib/api/media";
import {
  getRevision,
  submitRevision,
  updateRevision,
} from "@/lib/api/guideRevisions";
import { createObjective, createObjectiveRevision } from "@/lib/api/objectives";
import {
  getObjectiveRevision,
  submitObjectiveRevision,
  updateObjectiveRevision,
} from "@/lib/api/objectiveRevisions";
import {
  adoptSavedSnapshot,
  drawnEdgeId,
  graphToApi,
  guideEdgeId,
  withLiveTargets,
} from "@/lib/objectiveGraphEdits";

import {
  clearStoredDraft,
  createLocalDraftId,
  getStoredDraftsByType,
  setStoredDraft,
  useDebouncedContributionSave,
} from "@/lib/contributionStorage";

import { getWordCount } from "@/lib/wordCount";

const MAX_WORD_COUNT = 2500;

type PropTypes = {
  type: ContributionType | null;
  setType: (value: ContributionType) => void;
  step?: string;
  onStepChange?: (step: string) => void;
  onPublished?: () => void;
  draftId?: string;
  draftKind?: "guide" | "objective";
  sourceRevisionId?: string;
  editSlug?: string;
  todoTitle?: string;
  todoSummary?: string;
  todoIds: Array<string>;
  slug?: string;
};

type MultiGuide = GuideContribution & {
  localDraftId: string;
  revisionId: string | null;
};

const createGuideContData = (): GuideContribution => ({
  type: "theoretical",
  title: "",
  summary: "",
  body: "",
  subjects: [],
  newSubjects: [],
  prereqs: [],
  followUps: [],
  requests: [],
  disclaimers: [],
});

const createMultiGuide = (): MultiGuide => ({
  localDraftId: createLocalDraftId(),
  revisionId: null,
  ...createGuideContData(),
});

const createVariantContData = (): VariantContribution => ({
  type: "theoretical",
  title: "",
  summary: "",
  baseGuide: "",
  subjects: [],
  newSubjects: [],
  prereqs: [],
  requests: [],
  followUps: [],
  body: "",
  disclaimers: [],
});

const createObjectiveContData = (): ObjectiveContribution => ({
  title: "",
  summary: "",
  changeSummary: "",
  targets: [],
  featuredSubObjective: "",
  subObjectives: [],
  subjects: [],
  newSubjects: [],
  graph: { nodes: [], edges: [] },
});

type ObjectiveRevisionData = Awaited<ReturnType<typeof getObjectiveRevision>>;

const objectiveGraphFromSnapshot = (
  snapshot: ObjectiveRevisionData["snapshot"]
): ObjectiveGraphData => {
  const nodeIdByBaseId = new Map<string, string>();
  const nodes: Array<ObjectiveGraphNode> = [];

  for (const n of snapshot.nodes) {
    if (n.guide_base_id === null) {
      nodes.push({
        id: n.id,
        type: "guide_request",
        title: n.title ?? "",
        summary: n.summary ?? "",
      });
      continue;
    }

    nodeIdByBaseId.set(n.guide_base_id, n.id);
    nodes.push({
      id: n.id,
      type: "guide",
      guideBaseId: n.guide_base_id,
      guideSlug: n.slug ?? "",
      title: n.title ?? n.slug ?? "",
    });
  }

  const drawnEdges = snapshot.drawn_edges.map((e) => ({
    id: drawnEdgeId(e.from_node_id, e.to_node_id),
    source: e.from_node_id,
    target: e.to_node_id,
  }));
  const drawnIds = new Set(drawnEdges.map((e) => e.id));

  const guideEdges = snapshot.raw_edges.flatMap((e) => {
    const source = nodeIdByBaseId.get(e.from_id);
    const target = nodeIdByBaseId.get(e.to_id);
    if (!source || !target) return [];
    if (drawnIds.has(drawnEdgeId(source, target))) return [];

    return [{ id: guideEdgeId(source, target), source, target }];
  });

  return { nodes, edges: [...drawnEdges, ...guideEdges] };
};

const objectiveDataFromRevision = (
  data: ObjectiveRevisionData
): ObjectiveContribution => {
  const targetNodes = data.snapshot.nodes
    .filter((n) => n.is_target)
    .sort(
      (a, b) =>
        (a.target_position ?? Number.POSITIVE_INFINITY) -
        (b.target_position ?? Number.POSITIVE_INFINITY)
    );

  // Saved curation leaves order rows or excluded prerequisites. Preserve
  // empty target sequences once that persisted choice exists.
  const curated =
    data.snapshot.orders.length > 0 ||
    data.snapshot.nodes.some((n) => !n.is_included);

  return {
    title: data.revision.title ?? "",
    summary: data.revision.summary ?? "",
    changeSummary: data.revision.change_summary ?? "",
    targets: targetNodes.map((n) => n.id),
    featuredSubObjective: targetNodes.find((n) => n.is_featured)?.id ?? "",
    subObjectives: curated
      ? targetNodes.map((n) => {
          const sequence = data.snapshot.orders
            .filter((o) => o.target_node_id === n.id)
            .map((o) => o.node_id);

          return {
            targetNodeId: n.id,
            selectedNodeIds: sequence,
            curatedSequence: sequence,
          };
        })
      : [],

    subjects: data.subjects
      .filter((s) => s.status === "published")
      .map((s) => s.id),
    newSubjects: data.subjects
      .filter((s) => s.status !== "published")
      .map((s) => ({ id: s.id, name: s.name, summary: s.summary ?? "" })),

    graph: objectiveGraphFromSnapshot(data.snapshot),
  };
};

type NewSubject = {
  id?: string;
  name: string;
  summary: string;
};

const existingTagIds = (newSubjects: Array<NewSubject>) =>
  newSubjects.map((s) => s.id).filter((id): id is string => !!id);

const unsavedSubjects = (newSubjects: Array<NewSubject>) =>
  newSubjects
    .filter((s) => !s.id)
    .map((s) => ({
      name: s.name,
      summary: s.summary || null,
    }));

export default function ContributionFlow({
  type,
  setType,
  step,
  onStepChange,
  onPublished,
  draftId,
  draftKind,
  sourceRevisionId,
  editSlug,
  todoTitle,
  todoSummary,
  todoIds,
  slug,
}: PropTypes) {
  const [guideContData, setGuideContData] = useState<Array<MultiGuide>>(() => {
    if (draftId || todoTitle) {
      return [createMultiGuide()];
    }

    const storedGuides = getStoredDraftsByType("guide");

    if (storedGuides.length > 0) {
      return storedGuides.map((draft) => ({
        localDraftId: draft.localDraftId,
        revisionId: draft.revisionId,
        ...draft.data,
      }));
    }

    return [createMultiGuide()];
  });

  useEffect(() => {
    function handleUpdate() {
      const storedGuides = getStoredDraftsByType("guide");

      if (storedGuides.length === 0) {
        setGuideContData([createMultiGuide()]);
        return;
      }

      setGuideContData(
        storedGuides.map((draft) => ({
          localDraftId: draft.localDraftId,
          revisionId: draft.revisionId,
          ...draft.data,
        }))
      );
    }

    window.addEventListener("existingDraftsAdded", handleUpdate);
    return () =>
      window.removeEventListener("existingDraftsAdded", handleUpdate);
  }, []);

  const [activeGuideId, setActiveGuideId] = useState<string>(
    () => guideContData[0]?.localDraftId ?? ""
  );

  const [variantLocalDraftId] = useState<string>(() => createLocalDraftId());

  const [variantContData, setVariantContData] = useState<VariantContribution>(
    () => {
      if (draftId) {
        return createVariantContData();
      }

      const storedVariants = getStoredDraftsByType("variant");

      return storedVariants[0]?.data ?? createVariantContData();
    }
  );

  useEffect(() => {
    if (slug && !variantContData.baseGuide) {
      getGuide(slug).then((guide) =>
        setVariantContData((prev) => ({ ...prev, baseGuide: guide.slug }))
      );
    }
  });

  const [objectiveLocalDraftId] = useState<string>(() => createLocalDraftId());

  const [objectiveContData, setObjectiveContData] =
    useState<ObjectiveContribution>(() => {
      if (draftId || editSlug) {
        return createObjectiveContData();
      }

      const storedObjectives = getStoredDraftsByType("objective");

      return storedObjectives[0]?.data ?? createObjectiveContData();
    });

  const skipTypeStep = !!editSlug || !!draftId;

  const StepperInstance = useMemo(() => {
    if (!type) {
      return defineStepper(typeStep);
    }

    if (skipTypeStep) {
      return defineStepper(flows[type]);
    }

    return defineStepper([...typeStep, ...flows[type]]);
  }, [type, skipTypeStep]);

  const { Stepper } = StepperInstance;

  const initialStep = useMemo(() => {
    if (!type) {
      return "type";
    }

    return StepperInstance.parseStep(step) ?? flows[type][0].id;
  }, [type, step, StepperInstance]);

  const [currentStep, setCurrentStep] = useState<string>(initialStep);

  useEffect(() => {
    setCurrentStep(initialStep);
  }, [initialStep]);

  return (
    <Stepper.Root
      linear
      step={currentStep}
      onStepChange={(newStep: string) => {
        setCurrentStep(newStep);
        onStepChange?.(newStep);
      }}
      className="flex min-h-0 w-full flex-1 flex-col gap-8"
    >
      {({ stepper }: any) => (
        <Inner
          Stepper={Stepper}
          stepper={stepper}
          type={type}
          setType={setType}
          skipTypeStep={skipTypeStep}
          activeStep={currentStep}
          step={step}
          onPublished={onPublished}
          draftId={draftId}
          draftKind={draftKind}
          sourceRevisionId={sourceRevisionId}
          editSlug={editSlug}
          todoTitle={todoTitle}
          todoSummary={todoSummary}
          todoIds={todoIds}
          guideContData={guideContData}
          setGuideContData={setGuideContData}
          activeGuideId={activeGuideId}
          setActiveGuideId={setActiveGuideId}
          variantLocalDraftId={variantLocalDraftId}
          variantContData={variantContData}
          setVariantContData={setVariantContData}
          objectiveLocalDraftId={objectiveLocalDraftId}
          objectiveContData={objectiveContData}
          setObjectiveContData={setObjectiveContData}
        />
      )}
    </Stepper.Root>
  );
}

function Inner({
  Stepper,
  stepper,
  type,
  setType,
  skipTypeStep,
  activeStep,
  step,
  onPublished,
  draftId,
  draftKind,
  sourceRevisionId,
  editSlug,
  todoTitle,
  todoSummary,
  todoIds,
  activeGuideId,
  setActiveGuideId,
  guideContData,
  setGuideContData,
  variantLocalDraftId,
  variantContData,
  setVariantContData,
  objectiveLocalDraftId,
  objectiveContData,
  setObjectiveContData,
}: {
  Stepper: any;
  stepper: any;
  type: ContributionType | null;
  setType: (value: ContributionType) => void;
  skipTypeStep: boolean;
  activeStep: string;
  step?: string;
  onPublished?: () => void;
  draftId?: string;
  draftKind?: "guide" | "objective";
  sourceRevisionId?: string;
  editSlug?: string;
  todoTitle?: string;
  todoSummary?: string;
  todoIds: Array<string>;

  activeGuideId: string;
  setActiveGuideId: Dispatch<SetStateAction<string>>;

  guideContData: Array<MultiGuide>;
  setGuideContData: Dispatch<SetStateAction<Array<MultiGuide>>>;

  variantLocalDraftId: string;
  variantContData: VariantContribution;
  setVariantContData: Dispatch<SetStateAction<VariantContribution>>;

  objectiveLocalDraftId: string;
  objectiveContData: ObjectiveContribution;
  setObjectiveContData: Dispatch<SetStateAction<ObjectiveContribution>>;
}) {
  const activeGuide: MultiGuide = useMemo(() => {
    const foundGuide = guideContData.find(
      (guide) => guide.localDraftId === activeGuideId
    );

    if (foundGuide) {
      return foundGuide;
    }

    return guideContData[0] ?? createMultiGuide();
  }, [guideContData, activeGuideId]);

  const updateActiveGuide = (update: Partial<MultiGuide>) => {
    setGuideContData((prev) =>
      prev.map((guide) =>
        guide.localDraftId === activeGuide.localDraftId
          ? { ...guide, ...update }
          : guide
      )
    );
  };

  const addGuide = () => {
    const newGuide = createMultiGuide();
    setGuideContData((prev) => [...prev, newGuide]);
    setActiveGuideId(newGuide.localDraftId);
    setType("guide");
  };

  // remove one local guide from state (workspace) and localstorage - NOT from server
  const removeGuide = (id: string) => {
    if (guideContData.length <= 1) {
      return;
    }

    clearStoredDraft(id);

    setGuideContData((prev) =>
      prev.filter((guide) => guide.localDraftId !== id)
    );

    if (activeGuideId === id) {
      const remaining = guideContData.filter(
        (guide) => guide.localDraftId !== id
      );
      setActiveGuideId(remaining[0]?.localDraftId ?? "");
    }
  };

  const updateActiveVariant = (update: Partial<VariantContribution>) => {
    setVariantContData((prev) => ({
      ...prev,
      ...update,
    }));
  };

  const pickType = (value: ContributionType) => {
    if (type === value) {
      return;
    }

    setType(value);

    const firstStep = flows[value][0].id;
    requestAnimationFrame(() => stepper.goTo(firstStep));
  };

  // revisionId fetched to the database - stored on EACH guide draft
  const [revisionId, setRevisionId] = useState<string | null>(() => {
    if (draftId) {
      return draftId;
    }
    return null;
  });

  const [autosaveReady, setAutosaveReady] = useState(!draftId && !editSlug);

  const {
    revisionId: removedRevisionId,
    localDraftId: removedLocalDraftId,
    ...savedGuide
  } = activeGuide;

  const guideSave = useDebouncedContributionSave(
    autosaveReady && type === "guide" ? activeGuide.localDraftId : null,
    autosaveReady && type === "guide" ? "guide" : null,
    savedGuide,
    activeGuide.revisionId,
    step
  );

  const variantSave = useDebouncedContributionSave(
    autosaveReady && type === "variant" ? variantLocalDraftId : null,
    autosaveReady && type === "variant" ? "variant" : null,
    variantContData,
    revisionId,
    step
  );

  const objectiveSave = useDebouncedContributionSave(
    autosaveReady && type === "objective" ? objectiveLocalDraftId : null,
    autosaveReady && type === "objective" ? "objective" : null,
    objectiveContData,
    revisionId,
    step
  );

  // whether the active contribution has edits that haven't been saved yet
  const isDirty =
    type === "guide"
      ? guideSave.isDirty
      : type === "variant"
        ? variantSave.isDirty
        : type === "objective"
          ? objectiveSave.isDirty
          : false;

  // whether the locally saved content is confirmed saved to the server too
  const isSynced =
    type === "guide"
      ? guideSave.isSynced
      : type === "variant"
        ? variantSave.isSynced
        : type === "objective"
          ? objectiveSave.isSynced
          : true;

  const [submitting, setSubmitting] = useState(false);

  const [publishAttempted, setPublishAttempted] = useState(false);

  const [showChangeSummary, setShowChangeSummary] = useState(false);

  const storeContributionDraft = (
    draftType: ContributionType,
    data: GuideContribution | VariantContribution | ObjectiveContribution,
    localDraftId: string,
    serverRevisionId: string | null,
    draftStep?: string
  ) => {
    console.log("storeContributionDraft called!");
    // console.log("prereqs: ", data.prereqs);
    // console.log("todos: ", data.prereqs);
    setStoredDraft({
      localDraftId,
      type: draftType,
      data,
      revisionId: serverRevisionId,
      step: draftStep,
      updatedAt: Date.now(),
    } as never);
  };

  const visibleSteps = useMemo(() => {
    if (!type) {
      return typeStep;
    }

    if (skipTypeStep) {
      return flows[type];
    }

    return [...typeStep, ...flows[type]];
  }, [type, skipTypeStep]);

  // seeding
  const seededRef = useRef(false);

  useEffect(() => {
    if (!todoTitle || seededRef.current) {
      return;
    }

    seededRef.current = true;

    setGuideContData((prev) =>
      prev.map((guide) =>
        guide.localDraftId === activeGuideId
          ? {
              ...guide,
              title: todoTitle,
              summary: todoSummary ?? guide.summary,
            }
          : guide
      )
    );

    setType("guide");
  }, [todoTitle, todoSummary, activeGuideId, setType]);

  useEffect(() => {
    if (!todoTitle || !seededRef.current || type !== "guide") {
      return;
    }

    const frame = requestAnimationFrame(() => {
      stepper.goTo("guide-info");
    });

    return () => cancelAnimationFrame(frame);
  }, [todoTitle, type, stepper]);

  // resume server draft
  const loadedDraftIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!draftId || loadedDraftIdRef.current === draftId) {
      return;
    }
    loadedDraftIdRef.current = draftId;

    if (draftKind === "objective") {
      getObjectiveRevision(draftId)
        .then((data) => {
          const objData = objectiveDataFromRevision(data);
          setObjectiveContData(objData);
          setShowChangeSummary(!!data.objective.current_revision_id);

          storeContributionDraft(
            "objective",
            objData,
            objectiveLocalDraftId,
            draftId,
            step ?? "objective-details"
          );

          setRevisionId(draftId);
          setType("objective");
          setAutosaveReady(true);

          const targetStep =
            step && step !== "type" ? step : "objective-details";
          requestAnimationFrame(() => stepper.goTo(targetStep));
        })
        .catch(() => {
          setRevisionId(null);
          toast.error("Could not load draft");
        });
      return;
    }

    getRevision(draftId)
      .then((data) => {
        const tagged = data.subjects
          .filter((s) => s.status === "published")
          .map((s) => s.id);

        const pending = data.subjects
          .filter((s) => s.status !== "published")
          .map((s) => ({ id: s.id, name: s.name, summary: s.summary ?? "" }));

        if (data.is_variant) {
          const knowledgeType =
            data.knowledge_type === "theoretical" ||
            data.knowledge_type === "practical"
              ? data.knowledge_type
              : "theoretical";
          const vData: VariantContribution = {
            type: knowledgeType,
            title: data.revision.title ?? "",
            summary: data.revision.summary ?? "",
            body: data.revision.body ?? "",
            baseGuide: data.base_slug ?? "",
            subjects: tagged,
            newSubjects: pending,
            prereqs: data.prerequisites,
            followUps: [],
            requests: data.todos,
            disclaimers: data.disclaimers,
          };

          setVariantContData(vData);

          storeContributionDraft(
            "variant",
            vData,
            variantLocalDraftId,
            draftId,
            step ?? "variant-info"
          );
        } else {
          const gData: MultiGuide = {
            localDraftId: createLocalDraftId(),
            revisionId: draftId,
            type: data.knowledge_type ?? "theoretical",
            title: data.revision.title ?? "",
            summary: data.revision.summary ?? "",
            body: data.revision.body ?? "",
            subjects: tagged,
            newSubjects: pending,
            prereqs: data.prerequisites,
            requests: data.todos,
            followUps: [],
            disclaimers: data.disclaimers,
          };

          setGuideContData([gData]);

          setActiveGuideId(gData.localDraftId);

          storeContributionDraft(
            "guide",
            {
              type: gData.type,
              title: gData.title,
              summary: gData.summary,
              body: gData.body,
              subjects: gData.subjects,
              newSubjects: gData.newSubjects,
              prereqs: gData.prereqs,
              followUps: [],
              requests: gData.requests,
              disclaimers: gData.disclaimers,
            },
            gData.localDraftId,
            draftId,
            step ?? "guide-info"
          );
        }

        setRevisionId(draftId);

        setType(data.is_variant ? "variant" : "guide");

        setAutosaveReady(true);

        requestAnimationFrame(() =>
          stepper.goTo(
            step ?? (data.is_variant ? "variant-details" : "guide-info")
          )
        );
      })
      .catch(() => {
        setRevisionId(null);
        toast.error("Could not load draft");
      });
  }, [
    draftId,
    draftKind,
    objectiveLocalDraftId,
    variantLocalDraftId,
    step,
    stepper,
    setType,
  ]);

  // objective source revision
  const seededSourceRef = useRef(false);

  useEffect(() => {
    if (!sourceRevisionId || !editSlug || seededSourceRef.current) {
      return;
    }

    seededSourceRef.current = true;

    getObjectiveRevision(sourceRevisionId)
      .then((data) => {
        setObjectiveContData({
          ...objectiveDataFromRevision(data),
          changeSummary: "",
        });

        setShowChangeSummary(!!data.objective.current_revision_id);
        setType("objective");
        requestAnimationFrame(() => stepper.goTo("objective-details"));
      })
      .catch(() => {
        toast.error("Could not load objective");
      });
  }, [sourceRevisionId, editSlug, stepper]);

  const [subjectOptions, setSubjectOptions] = useState<
    Awaited<ReturnType<typeof listSubjects>>
  >([]);
  const [guideOptions, setGuideOptions] = useState<
    Awaited<ReturnType<typeof listGuides>>
  >([]);

  useEffect(() => {
    const controller = new AbortController();
    const opts = { signal: controller.signal };

    listSubjects(opts)
      .then(setSubjectOptions)
      .catch(() => {});

    listGuides(opts)
      .then(setGuideOptions)
      .catch(() => {});

    return () => controller.abort();
  }, []);

  // server draft payload
  const draftFields = (guide: MultiGuide) => {
    return {
      title: guide.title || null,
      summary: guide.summary || null,
      body: guide.body || null,
      tags: [...guide.subjects, ...existingTagIds(guide.newSubjects)],
      prerequisites: guide.prereqs,
      newSubjects: unsavedSubjects(guide.newSubjects),
      requests: guide.requests,
      disclaimers: guide.disclaimers,
    };
  };

  const variantDraftFields = () => ({
    title: variantContData.title || null,
    summary: variantContData.summary || null,
    body: variantContData.body || null,
    tags: [
      ...variantContData.subjects,
      ...existingTagIds(variantContData.newSubjects),
    ],
    newSubjects: unsavedSubjects(variantContData.newSubjects),
    prerequisites: variantContData.prereqs,
    requests: variantContData.requests,
    follow_ups: variantContData.followUps,
  });

  const objectiveTagFields = () => ({
    tags: [
      ...objectiveContData.subjects,
      ...existingTagIds(objectiveContData.newSubjects),
    ],
    newSubjects: unsavedSubjects(objectiveContData.newSubjects),
  });

  const objectiveTargets = () => {
    // A sequence can still name a card deleted from the canvas since.
    const onCanvas = new Set(objectiveContData.graph.nodes.map((n) => n.id));

    return objectiveContData.targets.map((nodeId) => {
      const sub = objectiveContData.subObjectives.find(
        (s) => s.targetNodeId === nodeId
      );

      return {
        node_id: nodeId,
        is_featured: objectiveContData.featuredSubObjective === nodeId,
        ...(sub
          ? { sequence: sub.curatedSequence.filter((id) => onCanvas.has(id)) }
          : {}),
      };
    });
  };

  const adoptedRef = useRef(false);
  const adoptSaved = ({
    snapshot,
  }: Awaited<ReturnType<typeof updateObjectiveRevision>>) => {
    adoptedRef.current = true;
    setObjectiveContData((prev) => adoptSavedSnapshot(prev, snapshot));
  };

  // objectiveSave marks itself synced without a render, so ask for one.
  const [, rerenderAfterAdopt] = useState(0);
  useEffect(() => {
    if (!adoptedRef.current) return;
    adoptedRef.current = false;
    storeContributionDraft(
      "objective",
      objectiveContData,
      objectiveLocalDraftId,
      revisionId,
      step
    );
    objectiveSave.cancel();
    rerenderAfterAdopt((n) => n + 1);
  });

  // prevent two simultaneous create requests
  const creatingRef = useRef<Promise<string> | null>(null);

  // for batch submit, each guide gets its own revisionId
  const persistGuide = async (guide: MultiGuide) => {
    if (guide.revisionId) {
      await updateRevision(guide.revisionId, draftFields(guide));

      return guide.revisionId;
    }

    const newRevisionId = await createGuide({
      knowledge_type: guide.type === "practical" ? "practical" : "theoretical",
      ...draftFields(guide),
      requestClaims: todoIds,
    });

    // store the server revisionId on this guide only
    setGuideContData((prev) =>
      prev.map((g) =>
        g.localDraftId === guide.localDraftId
          ? { ...g, revisionId: newRevisionId }
          : g
      )
    );

    return newRevisionId;
  };

  // server persistence - guide revisionId lives on the active guide itself
  const persistDraft = async () => {
    if (type === "objective") {
      // An empty graph would delete every node, so it is not sent.
      const sendsGraph = objectiveContData.graph.nodes.length > 0;
      const graphField = sendsGraph
        ? { graph: graphToApi(objectiveContData.graph) }
        : {};
      const saveRevision = async (
        id: string,
        body: Parameters<typeof updateObjectiveRevision>[1]
      ) => {
        const saved = await updateObjectiveRevision(id, body);
        if (sendsGraph) adoptSaved(saved);
      };

      if (revisionId) {
        await saveRevision(revisionId, {
          title: objectiveContData.title || undefined,
          summary: objectiveContData.summary || undefined,
          change_summary: objectiveContData.changeSummary || null,
          ...objectiveTagFields(),
          targets: objectiveTargets(),
          ...graphField,
        });

        return revisionId;
      }

      if (editSlug) {
        if (!creatingRef.current) {
          creatingRef.current = createObjectiveRevision(editSlug)
            .then(async (id) => {
              await saveRevision(id, {
                title: objectiveContData.title || undefined,
                summary: objectiveContData.summary || undefined,
                change_summary: objectiveContData.changeSummary || null,
                ...objectiveTagFields(),
                targets: objectiveTargets(),
                ...graphField,
              });

              setRevisionId(id);

              return id;
            })
            .finally(() => {
              creatingRef.current = null;
            });
        }

        return creatingRef.current;
      }

      if (!creatingRef.current) {
        creatingRef.current = createObjective({
          title: objectiveContData.title || undefined,
          summary: objectiveContData.summary || undefined,
          ...objectiveTagFields(),
        })
          .then(async (id) => {
            await saveRevision(id, {
              targets: objectiveTargets(),
              ...graphField,
            });

            setRevisionId(id);

            return id;
          })
          .finally(() => {
            creatingRef.current = null;
          });
      }

      return creatingRef.current;
    }

    if (type === "guide") {
      // active guide owns its own server revisionId.
      return persistGuide(activeGuide);
    }

    // variant
    if (revisionId) {
      await updateRevision(revisionId, variantDraftFields());
      return revisionId;
    }

    if (!variantContData.baseGuide) {
      throw new Error("Pick a base guide before saving");
    }

    if (!creatingRef.current) {
      creatingRef.current = addGuideVariant(
        variantContData.baseGuide,
        variantDraftFields()
      )
        .then((id) => {
          setRevisionId(id);
          return id;
        })
        .finally(() => {
          creatingRef.current = null;
        });
    }

    return creatingRef.current;
  };

  // image upload
  const uploadGuideImage = async (file: File) => {
    try {
      const id =
        type === "guide"
          ? (activeGuide.revisionId ?? (await persistDraft()))
          : (revisionId ?? (await persistDraft()));

      if (!id) {
        throw new Error("Failed to save draft before uploading image");
      }

      const { url } = await uploadMedia(file, id);

      return url;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not upload image");
      throw e;
    }
  };

  // manual save
  const saveDraft = async () => {
    setSubmitting(true);

    try {
      const id = await persistDraft();

      // keep localStorage in sync with the server revision ID
      if (type === "guide") {
        storeContributionDraft(
          "guide",
          savedGuide,
          activeGuide.localDraftId,
          id,
          step
        );

        // update guide in state so revisionId is available
        if (id && id !== activeGuide.revisionId) {
          setGuideContData((prev) =>
            prev.map((guide) =>
              guide.localDraftId === activeGuide.localDraftId
                ? { ...guide, revisionId: id }
                : guide
            )
          );
        }

        guideSave.markSynced();
      }

      if (type === "variant") {
        storeContributionDraft(
          "variant",
          variantContData,
          variantLocalDraftId,
          id,
          step
        );

        variantSave.markSynced();
      }

      if (type === "objective") {
        storeContributionDraft(
          "objective",
          objectiveContData,
          objectiveLocalDraftId,
          id,
          step
        );

        // after a graph save the adopted answer marks itself synced
        if (objectiveContData.graph.nodes.length === 0)
          objectiveSave.markSynced();
      }

      toast.success("Draft saved");

      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save draft");

      return false;
    } finally {
      setSubmitting(false);
    }
  };

  // objective validation
  const missingObjectiveFields = () => {
    const missing: Array<{ field: string; label: string }> = [];

    if (!objectiveContData.title.trim()) {
      missing.push({
        field: "title",
        label: "a title",
      });
    }

    if (!objectiveContData.summary.trim()) {
      missing.push({
        field: "summary",
        label: "a summary",
      });
    }

    if (showChangeSummary && !objectiveContData.changeSummary.trim()) {
      missing.push({
        field: "changeSummary",
        label: "a change summary",
      });
    }

    if (
      objectiveContData.subjects.length === 0 &&
      objectiveContData.newSubjects.length === 0
    ) {
      missing.push({
        field: "subjects",
        label: "a subject",
      });
    }

    if (objectiveContData.targets.length === 0) {
      missing.push({
        field: "targets",
        label: "a target guide",
      });
    }

    return missing;
  };

  const invalidObjectiveFields = publishAttempted
    ? new Set(missingObjectiveFields().map((m) => m.field))
    : undefined;

  const wordLimitMessage = (guide: MultiGuide) => {
    const text = guide.body.trim();
    const wordCount = getWordCount(text);

    if (wordCount <= MAX_WORD_COUNT) {
      return null;
    }

    return `Your guide currently has ${wordCount.toLocaleString()} words. Please reduce it to ${MAX_WORD_COUNT.toLocaleString()} words or fewer.`;
  };

  type SubmitOutcome = { ok: true } | { ok: false; reason: string };

  // per-guide outcome without interrupting batch
  const submitGuide = async (guide: MultiGuide): Promise<SubmitOutcome> => {
    const overLimit = wordLimitMessage(guide);

    if (overLimit) {
      return { ok: false, reason: overLimit };
    }

    try {
      const id = await persistGuide(guide);
      await submitRevision(id);

      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        reason: e instanceof Error ? e.message : "Could not submit",
      };
    }
  };

  // batch send; errors/refusals stay draft, others get sent
  const submitAllGuides = async () => {
    const submitted = new Set<string>();

    for (const guide of guideContData) {
      const label = guide.title.trim() || "Untitled guide";
      const outcome = await submitGuide(guide);

      if (outcome.ok) {
        submitted.add(guide.localDraftId);
        toast.success(`Submitted for review: ${label}`);
        continue;
      }

      toast.error(`Could not submit: ${label}`, {
        description: outcome.reason,
      });
    }

    guideSave.cancel();
    submitted.forEach(clearStoredDraft);
    setRevisionId(null);

    const remaining = guideContData.filter(
      (guide) => !submitted.has(guide.localDraftId)
    );

    if (remaining.length > 0) {
      // persistGuide may have stored new revisionIds meanwhile; filter the
      // latest state rather than the snapshot this loop walked.
      setGuideContData((prev) =>
        prev.filter((guide) => !submitted.has(guide.localDraftId))
      );
      setActiveGuideId(remaining[0].localDraftId);

      return;
    }

    const newGuide = createMultiGuide();
    setGuideContData([newGuide]);
    setActiveGuideId(newGuide.localDraftId);
    onPublished?.();
  };

  // publish
  const publish = async () => {
    setSubmitting(true);

    try {
      if (type === "guide") {
        await submitAllGuides();

        return;
      }

      if (type === "objective") {
        const missing = missingObjectiveFields();

        if (missing.length > 0) {
          setPublishAttempted(true);

          const onlyTargetMissing = missing.every((m) => m.field === "targets");
          stepper.goTo(
            onlyTargetMissing ? "objective-design" : "objective-details"
          );

          throw new Error(
            `Your objective is missing ${missing.map((m) => m.label).join(", ")}`
          );
        }

        setPublishAttempted(false);
      }

      const id = await persistDraft();

      if (!id) {
        throw new Error("Failed to save draft before publishing");
      }

      if (type === "objective") {
        await submitObjectiveRevision(id);

        objectiveSave.cancel();

        clearStoredDraft(objectiveLocalDraftId);
        setObjectiveContData(createObjectiveContData());
        setRevisionId(null);
        onPublished?.();

        toast.success("Objective published");

        return;
      }

      if (type === "variant") {
        await submitRevision(id);

        variantSave.cancel();

        clearStoredDraft(variantLocalDraftId);
        setVariantContData(createVariantContData());
        setRevisionId(null);

        onPublished?.();

        toast.success("Submitted for review");
      }
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : type === "objective"
            ? "Could not publish"
            : "Could not submit"
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (skipTypeStep && !type) {
    return null;
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-6 pb-20 sm:pb-0">
      <MobileStepProgress steps={visibleSteps} activeStep={activeStep} />

      <Stepper.List className="hidden w-full items-center justify-center text-sm sm:flex">
        <Stepper.Items>
          {(item: any, index: number) => (
            <Fragment key={item.id}>
              {index > 0 && (
                <ChevronRight className="mx-1 size-4 shrink-0 text-muted-foreground/50" />
              )}

              <Stepper.Item step={item.id}>
                <Stepper.Trigger className="mono-micro flex shrink-0 items-center gap-2 rounded-full border border-border bg-background px-2 py-2 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted data-[status=active]:border-primary data-[status=active]:bg-primary/10 data-[status=active]:text-primary data-[status=active]:ring-1 data-[status=active]:ring-primary/20">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">
                    {index + 1}
                  </span>

                  <Stepper.Title className="max-w-[20ch] truncate font-bold" />
                </Stepper.Trigger>
              </Stepper.Item>
            </Fragment>
          )}
        </Stepper.Items>
      </Stepper.List>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!skipTypeStep && (
          <SelectType pickType={pickType} type={type} Stepper={Stepper} />
        )}

        <GuideInfo
          Stepper={Stepper}
          type={type}
          guideContData={activeGuide}
          onGuideChange={updateActiveGuide}
          guides={guideContData}
          subjects={subjectOptions}
          guideOptions={guideOptions}
          activeGuideId={activeGuideId}
          onSelectGuide={setActiveGuideId}
          onAddGuide={addGuide}
          onDeleteGuide={removeGuide}
          body={type === "guide" ? activeGuide.body : variantContData.body}
          onBodyChange={(body) => {
            if (type === "guide") {
              updateActiveGuide({ body });
            } else {
              setVariantContData((prev) => ({ ...prev, body }));
            }
          }}
          onUploadImage={uploadGuideImage}
          hideBackBtn={skipTypeStep}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <PreviewGuide
          Stepper={Stepper}
          type={type}
          guides={guideContData}
          subjects={subjectOptions}
          activeGuideId={activeGuideId}
          onSelectGuide={setActiveGuideId}
          onAddGuide={addGuide}
          onDeleteGuide={removeGuide}
          onSaveDraft={saveDraft}
          onPublish={publish}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <VariantInfo
          Stepper={Stepper}
          type={type}
          variantContData={variantContData}
          onVariantChange={updateActiveVariant}
          guides={guideOptions}
          subjects={subjectOptions}
          body={variantContData.body}
          onBodyChange={(body) => updateActiveVariant({ body })}
          hideBackBtn={skipTypeStep}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <PreviewVariant
          Stepper={Stepper}
          type={type}
          guide={variantContData}
          subjects={subjectOptions}
          onSaveDraft={saveDraft}
          onPublish={publish}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <ObjectiveDetails
          Stepper={Stepper}
          objectiveContData={objectiveContData}
          setObjectiveContData={setObjectiveContData}
          subjects={subjectOptions}
          showChangeSummary={showChangeSummary}
          invalidFields={invalidObjectiveFields}
          hideBackBtn={skipTypeStep}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <OrderTargetGuides
          Stepper={Stepper}
          objectiveContData={objectiveContData}
          setObjectiveContData={setObjectiveContData}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
          guides={guideOptions}
        />

        <ObjectiveDesign
          Stepper={Stepper}
          type={type}
          guides={guideOptions}
          objectiveGraph={objectiveContData.graph}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
          setObjectiveGraph={(update) =>
            setObjectiveContData((prev) =>
              withLiveTargets(
                prev,
                typeof update === "function" ? update(prev.graph) : update
              )
            )
          }
        />

        <OrderObjectiveGuides
          Stepper={Stepper}
          objectiveContData={objectiveContData}
          setObjectiveContData={setObjectiveContData}
          onSaveDraft={saveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
          guides={guideOptions}
        />

        <PreviewObjective
          Stepper={Stepper}
          objectiveContData={objectiveContData}
          setObjectiveContData={setObjectiveContData}
          onSaveDraft={saveDraft}
          onPublish={publish}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
          guideOptions={guideOptions}
          subjectOptions={subjectOptions}
        />

        <GuideRequestDetails Stepper={Stepper} onSubmitted={onPublished} />
      </div>
    </div>
  );
}
