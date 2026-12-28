import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import NostalgicLayout from "../components/NostalgicLayout";
import BBSFeaturesTab from "../components/bbs/BBSFeaturesTab";
import StepRenderer from "../components/StepRenderer";
import BatchSection from "../components/sections/BatchSection";
import { batchLookupConfig } from "../config/services/batchConfigs";
import { PageFooter } from "../components/common";
import { highlightPublicId } from "../components/ApiUrlDisplay";
import { callApi } from "../utils/apiHelpers";
import { bbsSteps } from "../config/services/bbsSteps";
import { bbsEmbedConfig } from "../config/embedConfigs";
import { API_BASE } from "../config/commonSteps";

// 埋め込みページ用の多言語テキスト
// posted は文単位（"。" / "!" 区切り）で行を分けて配列で持ち、行ごとに描画する。
// コンテナ幅での文の途中折返しを避ける（Issue #26 オーナー実機指摘）。
const embedTexts = {
  ja: {
    title: "ここにコメントを書き込んでください！",
    note: "※アカウント不要で誰でも書き込めます",
    posted: ["書き込みありがとうございます。", "元のページに戻って再読み込みすると反映されます。"],
  },
  en: {
    title: "Leave a comment here!",
    note: "*No account required - anyone can post",
    posted: ["Thanks for posting!", "Go back to the original page and reload to see it reflected."],
  },
};

function getEmbedLang(): "ja" | "en" {
  const lang = navigator.language || "";
  return lang.startsWith("ja") ? "ja" : "en";
}

export default function BBSPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const embedId = searchParams.get("id");
  const currentPage = embedId ? "embed" : location.pathname === "/bbs/usage" ? "usage" : "features";

  // Field state
  const [publicId, setPublicId] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");

  // Create step additional fields
  const [title, setTitle] = useState("");
  const [maxMessages, setMaxMessages] = useState("");
  const [messagesPerPage, setMessagesPerPage] = useState("");

  // Post step fields
  const [postAuthor, setPostAuthor] = useState("");
  const [postMessage, setPostMessage] = useState("");
  const [standardValue, setStandardValue] = useState("");
  const [incrementalValue, setIncrementalValue] = useState("");
  const [emoteValue, setEmoteValue] = useState("");

  // Message edit/delete fields
  const [messageId, setMessageId] = useState("");
  const [editMessage, setEditMessage] = useState("");

  // Settings fields
  const [settingsTitle, setSettingsTitle] = useState("");
  const [settingsMaxMessages, setSettingsMaxMessages] = useState("");
  const [settingsMessagesPerPage, setSettingsMessagesPerPage] = useState("");
  const [settingsWebhookUrl, setSettingsWebhookUrl] = useState("");
  const [standardSelectLabel, setStandardSelectLabel] = useState("");
  const [standardSelectOptions, setStandardSelectOptions] = useState("");
  const [incrementalSelectLabel, setIncrementalSelectLabel] = useState("");
  const [incrementalSelectOptions, setIncrementalSelectOptions] = useState("");
  const [emoteSelectLabel, setEmoteSelectLabel] = useState("");
  const [emoteSelectOptions, setEmoteSelectOptions] = useState("");

  // Response state
  const [createResponse, setCreateResponse] = useState("");
  const [lookupResponse, setLookupResponse] = useState("");
  const [postResponse, setPostResponse] = useState("");
  const [getResponse, setGetResponse] = useState("");
  const [updateResponse, setUpdateResponse] = useState("");
  const [removeResponse, setRemoveResponse] = useState("");
  const [updateAuthorResponse, setUpdateAuthorResponse] = useState("");
  const [removeAuthorResponse, setRemoveAuthorResponse] = useState("");
  const [clearResponse, setClearResponse] = useState("");
  const [deleteResponse, setDeleteResponse] = useState("");
  const [ownerGetResponse, setOwnerGetResponse] = useState("");
  const [updateSettingsResponse, setUpdateSettingsResponse] = useState("");

  // Language demo state
  const [demoLang, setDemoLang] = useState<"" | "ja" | "en">("");

  // 埋め込みページで投稿/編集/削除が成功したらリロード誘導を表示する
  const [embedPosted, setEmbedPosted] = useState(false);

  // nostalgic-bbs コンポーネントが成功時に発火する CustomEvent を拾う（埋め込み表示時のみ意味を持つ）
  useEffect(() => {
    if (!embedId) return;
    const handlePosted = () => setEmbedPosted(true);
    document.addEventListener("nostalgic-bbs-posted", handlePosted);
    return () => document.removeEventListener("nostalgic-bbs-posted", handlePosted);
  }, [embedId]);

  // Field values for StepRenderer
  const fieldValues = {
    url: { value: url, onChange: setUrl },
    token: { value: token, onChange: setToken },
    publicId: { value: publicId, onChange: setPublicId },
    webhookUrl: { value: webhookUrl, onChange: setWebhookUrl },
    title: { value: title, onChange: setTitle },
    maxMessages: { value: maxMessages, onChange: setMaxMessages },
    messagesPerPage: { value: messagesPerPage, onChange: setMessagesPerPage },
    postAuthor: { value: postAuthor, onChange: setPostAuthor },
    postMessage: { value: postMessage, onChange: setPostMessage },
    standardValue: { value: standardValue, onChange: setStandardValue },
    incrementalValue: { value: incrementalValue, onChange: setIncrementalValue },
    emoteValue: { value: emoteValue, onChange: setEmoteValue },
    messageId: { value: messageId, onChange: setMessageId },
    editMessage: { value: editMessage, onChange: setEditMessage },
    settingsTitle: { value: settingsTitle, onChange: setSettingsTitle },
    settingsMaxMessages: { value: settingsMaxMessages, onChange: setSettingsMaxMessages },
    settingsMessagesPerPage: {
      value: settingsMessagesPerPage,
      onChange: setSettingsMessagesPerPage,
    },
    settingsWebhookUrl: { value: settingsWebhookUrl, onChange: setSettingsWebhookUrl },
    standardSelectLabel: { value: standardSelectLabel, onChange: setStandardSelectLabel },
    standardSelectOptions: { value: standardSelectOptions, onChange: setStandardSelectOptions },
    incrementalSelectLabel: { value: incrementalSelectLabel, onChange: setIncrementalSelectLabel },
    incrementalSelectOptions: {
      value: incrementalSelectOptions,
      onChange: setIncrementalSelectOptions,
    },
    emoteSelectLabel: { value: emoteSelectLabel, onChange: setEmoteSelectLabel },
    emoteSelectOptions: { value: emoteSelectOptions, onChange: setEmoteSelectOptions },
  };

  // Handlers
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    let apiUrl = `${API_BASE}/bbs?action=create&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    if (title) apiUrl += `&title=${encodeURIComponent(title)}`;
    if (maxMessages) apiUrl += `&maxMessages=${maxMessages}`;
    if (messagesPerPage) apiUrl += `&messagesPerPage=${messagesPerPage}`;
    if (webhookUrl) apiUrl += `&webhookUrl=${encodeURIComponent(webhookUrl)}`;

    await callApi(apiUrl, setCreateResponse, setPublicId);
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    const apiUrl = `${API_BASE}/bbs?action=lookup&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    await callApi(apiUrl, setLookupResponse, setPublicId);
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicId || !postMessage) return;

    let apiUrl = `${API_BASE}/bbs?action=post&id=${encodeURIComponent(publicId)}&message=${encodeURIComponent(postMessage)}`;
    if (postAuthor) apiUrl += `&author=${encodeURIComponent(postAuthor)}`;
    if (standardValue) apiUrl += `&standardValue=${encodeURIComponent(standardValue)}`;
    if (incrementalValue) apiUrl += `&incrementalValue=${encodeURIComponent(incrementalValue)}`;
    if (emoteValue) apiUrl += `&emoteValue=${encodeURIComponent(emoteValue)}`;

    await callApi(apiUrl, setPostResponse);
  };

  const handleGet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicId) return;

    const apiUrl = `${API_BASE}/bbs?action=get&id=${encodeURIComponent(publicId)}`;
    await callApi(apiUrl, setGetResponse);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token || !messageId || !editMessage) return;

    const apiUrl = `${API_BASE}/bbs?action=update&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}&messageId=${messageId}&message=${encodeURIComponent(editMessage)}`;
    await callApi(apiUrl, setUpdateResponse);
  };

  const handleRemove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token || !messageId) return;

    const apiUrl = `${API_BASE}/bbs?action=remove&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}&messageId=${messageId}`;
    await callApi(apiUrl, setRemoveResponse);
  };

  const handleClear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    const apiUrl = `${API_BASE}/bbs?action=clear&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    await callApi(apiUrl, setClearResponse);
  };

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    const apiUrl = `${API_BASE}/bbs?action=delete&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    await callApi(apiUrl, setDeleteResponse);
  };

  const handleUpdateSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    let apiUrl = `${API_BASE}/bbs?action=update&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    if (settingsTitle) apiUrl += `&title=${encodeURIComponent(settingsTitle)}`;
    if (settingsMaxMessages) apiUrl += `&maxMessages=${settingsMaxMessages}`;
    if (settingsMessagesPerPage) apiUrl += `&messagesPerPage=${settingsMessagesPerPage}`;
    if (settingsWebhookUrl) apiUrl += `&webhookUrl=${encodeURIComponent(settingsWebhookUrl)}`;
    if (standardSelectLabel) {
      apiUrl += `&standardSelectLabel=${encodeURIComponent(standardSelectLabel)}&standardSelectOptions=${encodeURIComponent(standardSelectOptions)}`;
    }
    if (incrementalSelectLabel) {
      apiUrl += `&incrementalSelectLabel=${encodeURIComponent(incrementalSelectLabel)}&incrementalSelectOptions=${encodeURIComponent(incrementalSelectOptions)}`;
    }
    if (emoteSelectLabel) {
      apiUrl += `&emoteSelectLabel=${encodeURIComponent(emoteSelectLabel)}&emoteSelectOptions=${encodeURIComponent(emoteSelectOptions)}`;
    }

    await callApi(apiUrl, setUpdateSettingsResponse);
  };

  const handleEditMessageById = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicId || !messageId || !editMessage) return;

    const apiUrl = `${API_BASE}/bbs?action=update&id=${encodeURIComponent(publicId)}&messageId=${messageId}&message=${encodeURIComponent(editMessage)}`;
    await callApi(apiUrl, setUpdateAuthorResponse);
  };

  const handleDeleteMessageById = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicId || !messageId) return;

    const apiUrl = `${API_BASE}/bbs?action=remove&id=${encodeURIComponent(publicId)}&messageId=${messageId}`;
    await callApi(apiUrl, setRemoveAuthorResponse);
  };

  const handleOwnerGet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !token) return;

    const apiUrl = `${API_BASE}/bbs?action=get&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    await callApi(apiUrl, setOwnerGetResponse);
  };

  const handlers = {
    handleOwnerGet,
    handleCreate,
    handleLookup,
    handlePost,
    handleGet,
    handleUpdate,
    handleRemove,
    handleClear,
    handleDelete,
    handleUpdateSettings,
    handleEditMessageById,
    handleDeleteMessageById,
  };

  const responses = {
    ownerGetResponse,
    createResponse,
    lookupResponse,
    postResponse,
    getResponse,
    updateResponse,
    removeResponse,
    updateAuthorResponse,
    removeAuthorResponse,
    clearResponse,
    deleteResponse,
    updateSettingsResponse,
  };

  const renderEmbedCode = () => {
    const attrs = bbsEmbedConfig.attributes
      .map((attr) => `${attr.name}="${attr.defaultValue}"`)
      .join(" ");
    return `<script src="${bbsEmbedConfig.scriptUrl}"></script>
<${bbsEmbedConfig.componentName} id="公開ID" ${attrs}></${bbsEmbedConfig.componentName}>`;
  };

  const renderEmbedCodeWithId = () => {
    const attrs = bbsEmbedConfig.attributes
      .map((attr) => `${attr.name}="${attr.defaultValue}"`)
      .join(" ");
    return `<script src="${bbsEmbedConfig.scriptUrl}"></script>
<${bbsEmbedConfig.componentName} id="${publicId}" ${attrs}></${bbsEmbedConfig.componentName}>`;
  };

  const renderUsagePage = () => (
    <>
      <div className="nostalgic-title-bar">
        ★ Nostalgic BBS ★
        <br />
        使い方
      </div>

      <StepRenderer
        steps={bbsSteps}
        fieldValues={fieldValues}
        handlers={handlers}
        responses={responses}
        serviceName="掲示板"
      />

      <BatchSection apiBase={API_BASE} config={batchLookupConfig("/bbs")} />

      <div className="nostalgic-section">
        <p>
          <span className="nostalgic-section-title">
            <b>◆STEP 3: 掲示板埋め込み◆</b>
          </span>
        </p>
        <p>あなたのサイトのHTMLに以下のコードを追加してください。</p>
        <pre
          style={{
            backgroundColor: "#f0f0f0",
            padding: "10px",
            overflow: "auto",
            fontSize: "14px",
            margin: "10px 0",
          }}
        >
          {renderEmbedCode()
            .split("\n")
            .map((line, i) => (
              <span key={i}>
                {highlightPublicId(line)}
                {i < 1 && <br />}
              </span>
            ))}
        </pre>

        {bbsEmbedConfig.sections.map((section, idx) => (
          <div className="nostalgic-section" key={idx}>
            <p>
              <span className="nostalgic-section-title">
                <b>◆{section.title}◆</b>
              </span>
            </p>
            <p>
              {section.options.map((opt, optIdx) => (
                <span key={optIdx}>
                  <span>●</span> <span style={{ color: "#008000" }}>{opt.value}</span> -{" "}
                  {opt.description}
                  {optIdx < section.options.length - 1 && <br />}
                </span>
              ))}
            </p>
          </div>
        ))}

        <div className="nostalgic-section">
          <p>
            <span className="nostalgic-section-title">
              <b>◆TypeScript使用時の設定◆</b>
            </span>
          </p>
          <p>
            TypeScriptプロジェクトでWeb Componentsを使用する場合、プロジェクトルートに{" "}
            <code>types.d.ts</code> ファイルを作成してください。
          </p>
          <pre
            style={{
              backgroundColor: "#f0f0f0",
              padding: "10px",
              overflow: "auto",
              fontSize: "12px",
              margin: "10px 0",
            }}
          >
            {bbsEmbedConfig.typescriptType}
          </pre>
          <p style={{ fontSize: "14px", color: "#666" }}>
            ※この設定により、TypeScriptでWeb Componentsを使用してもビルドエラーが発生しません。
          </p>
        </div>

        <div className="nostalgic-section">
          <p>
            <span className="nostalgic-section-title">
              <b>◆言語切り替えテスト◆</b>
            </span>
          </p>
          <p style={{ marginBottom: "10px" }}>
            以下のコンポーネントの表示言語を切り替えます（UI全般に反映されます）
          </p>
          <div style={{ marginBottom: "15px" }}>
            <select
              value={demoLang}
              onChange={(e) => setDemoLang(e.target.value as "" | "ja" | "en")}
              style={{
                padding: "5px 10px",
                fontSize: "14px",
                border: "1px solid #666",
                backgroundColor: "#fff",
                cursor: "pointer",
              }}
            >
              <option value="">指定なし（ブラウザ言語）</option>
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </div>
          <div
            style={{
              display: "flex",
              gap: "20px",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: "12px", marginBottom: "5px" }}>Light</p>
              <nostalgic-bbs
                id="nostalgic-1cc54837"
                theme="light"
                limit="3"
                lang={demoLang || undefined}
              />
            </div>
          </div>
          <div
            style={{
              display: "flex",
              gap: "20px",
              justifyContent: "center",
              flexWrap: "wrap",
              marginTop: "20px",
            }}
          >
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: "12px", marginBottom: "5px" }}>Dark</p>
              <nostalgic-bbs
                id="nostalgic-4e2986a2"
                theme="dark"
                limit="3"
                lang={demoLang || undefined}
              />
            </div>
          </div>
        </div>
      </div>

      {publicId && (
        <div className="nostalgic-section">
          <p>
            <span style={{ color: "#ff8c00" }}>
              <b>◆掲示板設置方法◆</b>
            </span>
          </p>
          <p>
            公開ID:{" "}
            <span
              style={{
                backgroundColor: "#ffff00",
                padding: "2px 4px",
                fontFamily: "monospace",
              }}
            >
              {publicId}
            </span>
          </p>
          <p
            style={{
              backgroundColor: "#f0f0f0",
              padding: "10px",
              fontFamily: "monospace",
              fontSize: "14px",
              wordBreak: "break-all",
            }}
          >
            {renderEmbedCodeWithId()}
          </p>
        </div>
      )}

      <PageFooter servicePath="bbs" currentPage="usage" />
    </>
  );

  const renderFeaturesPage = () => (
    <>
      <BBSFeaturesTab />
      <PageFooter servicePath="bbs" currentPage="features" />
    </>
  );

  const renderEmbedPage = () => {
    const lang = getEmbedLang();
    const t = embedTexts[lang];
    return (
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100vw",
          height: "100vh",
          backgroundColor: "#fff",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          gap: "20px",
          padding: "20px",
          boxSizing: "border-box",
        }}
      >
        <p style={{ margin: 0, textAlign: "center", color: "#333" }}>
          {t.title}
          <br />
          <span style={{ fontSize: "12px", color: "#666" }}>{t.note}</span>
        </p>
        <nostalgic-bbs id={embedId!} theme="light" lang={lang} />
        {embedPosted && (
          <p
            style={{
              margin: 0,
              maxWidth: "480px",
              textAlign: "center",
              fontWeight: "bold",
              color: "#1b5e20",
              backgroundColor: "#ccffcc",
              border: "2px solid #2e7d32",
              borderRadius: "4px",
              padding: "10px 14px",
            }}
          >
            {t.posted.map((line, i) => (
              <span key={i}>
                {line}
                {i < t.posted.length - 1 && <br />}
              </span>
            ))}
          </p>
        )}
        <p style={{ margin: 0, fontSize: "12px", color: "#999" }}>
          Powered by{" "}
          <a
            href="https://nostalgic.llll-ll.com"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#666" }}
          >
            Nostalgic
          </a>
        </p>
      </div>
    );
  };

  if (currentPage === "embed") {
    return renderEmbedPage();
  }

  return (
    <NostalgicLayout serviceName="BBS" serviceIcon="💬">
      {currentPage === "usage" ? renderUsagePage() : renderFeaturesPage()}
    </NostalgicLayout>
  );
}
