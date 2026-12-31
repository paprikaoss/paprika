import { appEn } from "./app";
import { zoomBarEn } from "./frontends/zoomBar";
import { toolbarEn } from "./frontends/toolbar";
import { layersPanelEn } from "./frontends/layersPanel";
import { leftPanelSearchEn } from "./frontends/leftPanelSearch";
import { editorHeaderEn } from "./frontends/editorHeader";
import { fileTabsEn } from "./frontends/fileTabs";
import { fontImportEn } from "./frontends/fontImport";
import { fontPickerEn } from "./frontends/fontPicker";
import { propertiesPanelEn } from "./frontends/propertiesPanel";

import { activityEn } from "./frontends/activity";
import { workspaceNoticeEn } from "./frontends/workspaceNotice";
import { updateNoticeEn } from "./frontends/updateNotice";
import { communityEn } from "./frontends/community";
import { suggestionEn } from "./frontends/suggestion";
import { authEn } from "./frontends/auth";
import { settingsEn } from "./frontends/settings";
import { libraryPublishEn } from "./frontends/libraryPublish";
import { returnBarEn } from "./frontends/returnBar";
import { libraryUpdateEn } from "./frontends/libraryUpdate";
import { libraryMoveEn } from "./frontends/libraryMove";
import { libraryLoadEn } from "./frontends/libraryLoad";
import { librariesPanelEn } from "./frontends/librariesPanel";
import { historyPanelEn } from "./frontends/historyPanel";
import { designSystemEn } from "./frontends/designSystem";
import { teamEn } from "./frontends/team";
import { agentsEn } from "./frontends/agents";
import { connectAgentEn } from "./frontends/connectAgent";
import { pinsEn } from "./frontends/pins";
import { chatEn } from "./frontends/chat";
import { verifyReportEn } from "./frontends/verifyReport";
import { animationTimelineEn } from "./frontends/animationTimeline";
import { presentPlayerEn } from "./frontends/presentPlayer";
import { overviewEn } from "./frontends/overview";
import { importDialogEn } from "./frontends/importDialog";
import { liveDataEn } from "./frontends/liveData";
import { codeComponentsEn } from "./frontends/codeComponents";
import { scriptPaneEn } from "./frontends/scriptPane";
import { exportDialogEn } from "./frontends/exportDialog";
import { canvasErrorEn } from "./frontends/canvasError";
import { canvasEn } from "./frontends/canvas";
import { pixelEditorEn } from "./frontends/pixelEditor";
import { desktopChromeEn } from "./frontends/desktopChrome";

export const en = {
  app: appEn,
  home: {
    title: "Paprika",
    tagline: "A design tool your AI agents can draw on.",
    start: "Get started",
  },
  common: {
    working: "Working",
  },
  notifications: {
    label: "Notifications",
    close: "Close notification",
  },
  notFound: {
    title: "Page not found",
    home: "Back to home",
  },
  theme: {
    label: "Theme",
    system: "System",
    light: "Light",
    dark: "Dark",
  },
  language: {
    label: "Language",
    en: "English",
    "pt-BR": "Português (Brasil)",
  },
  frontends: {
    fontImport: fontImportEn,
    liveData: liveDataEn,
    codeComponents: codeComponentsEn,
    scriptPane: scriptPaneEn,
    fontPicker: fontPickerEn,
    propertiesPanel: propertiesPanelEn,
    agents: agentsEn,
    connectAgent: connectAgentEn,
    leftPanelSearch: leftPanelSearchEn,
    pins: pinsEn,
    chat: chatEn,
    verifyReport: verifyReportEn,
    animationTimeline: animationTimelineEn,
    presentPlayer: presentPlayerEn,
    team: teamEn,
    historyPanel: historyPanelEn,
    designSystem: designSystemEn,
    workspaceNotice: workspaceNoticeEn,
    updateNotice: updateNoticeEn,
    community: communityEn,
    suggestion: suggestionEn,
    auth: authEn,
    settings: settingsEn,
    libraryPublish: libraryPublishEn,
    returnBar: returnBarEn,
    libraryUpdate: libraryUpdateEn,
    libraryMove: libraryMoveEn,
    libraryLoad: libraryLoadEn,
    librariesPanel: librariesPanelEn,
    activity: activityEn,
    editorLayout: {
      left: {
        region: "Layers panel",
        resize: "Resize layers panel",
        show: "Show layers panel",
        hide: "Hide layers panel",
      },
      right: {
        region: "Properties panel",
        resize: "Resize properties panel",
        show: "Show properties panel",
        hide: "Hide properties panel",
      },
    },
    pagesPanel: {
      title: "Pages",
      designSystem: "Design system",
      newPage: "New page",
      pageList: "Pages",
      empty: "No pages yet.",
      renamePage: "Page name",
      menuLabel: "Page actions",
      rename: "Rename",
      moveUp: "Move up",
      moveDown: "Move down",
      copyLink: "Copy page link",
      moveToLibrary: "Move to a new library…",
      deletePage: "Delete page {{name}}",
      agentsOnPage_one: "{{count}} active agent on this page",
      loadingPage: "Loading page {{name}}",
      agentsOnPage_other: "{{count}} active agents on this page",
      deleteTitle: "Delete page “{{name}}”?",
      deleteDescription: "The page and everything on it will be removed.",
      deleteConfirm: "Delete page",
      deleteCancel: "Cancel",
    },
    editorHeader: editorHeaderEn,
    fileTabs: fileTabsEn,
    layersPanel: layersPanelEn,
    toolbar: toolbarEn,
    zoomBar: zoomBarEn,
    importDialog: importDialogEn,
    exportDialog: exportDialogEn,
    canvasError: canvasErrorEn,
    canvas: canvasEn,
    pixelEditor: pixelEditorEn,
    desktopChrome: desktopChromeEn,
    overview: overviewEn,
  },
} as const;
