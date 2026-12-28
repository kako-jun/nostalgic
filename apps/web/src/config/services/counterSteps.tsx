import { GreenParam } from "../../components/ApiUrlDisplay";
import { API_BASE, COMMON_FIELDS, type StepConfig } from "../commonSteps";
import { ownerGetStep, sumByPrefixStep } from "./extraSteps";

const ENDPOINT = "/visit";

// Create step (STEP 1)
const createStep: StepConfig = {
  id: "create",
  title: "◆STEP 1: カウンター作成◆",
  isOwnerStep: true,
  fields: [COMMON_FIELDS.url, COMMON_FIELDS.token, COMMON_FIELDS.webhookUrl],
  buttonText: "作成",
  handlerKey: "handleCreate",
  responseKey: "createResponse",
  buildApiUrl: (values) => {
    const url = values.url || "サイトURL";
    const token = values.token || "オーナートークン";
    const webhookUrl = values.webhookUrl;
    let apiUrl = `${API_BASE}${ENDPOINT}?action=create&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    if (webhookUrl) apiUrl += `&webhookUrl=${encodeURIComponent(webhookUrl)}`;
    return apiUrl;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=create&url=
      <GreenParam>{values.url || "サイトURL"}</GreenParam>
      &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
      {values.webhookUrl && (
        <>
          &webhookUrl=<GreenParam>{encodeURIComponent(values.webhookUrl)}</GreenParam>
        </>
      )}
    </>
  ),
};

// Display step (STEP 2)
const displayStep: StepConfig = {
  id: "display",
  title: "◆STEP 2: 表示プレビュー◆",
  description:
    "&type= で total・today・yesterday・week（7日間）・month（30日間）を選べます。type= が効くのは text と image だけです。テキストと画像は &digits= でゼロ埋め、画像は &theme= でテーマを指定できます。形式を省略すると JSON です。",
  fields: [{ ...COMMON_FIELDS.publicId }, COMMON_FIELDS.format],
  buttonText: "表示データ取得",
  handlerKey: "handleDisplay",
  responseKey: "displayResponse",
  buildApiUrl: (values) => {
    const id = values.publicId || "公開ID";
    const format = values.format || "json";
    return `${API_BASE}${ENDPOINT}?action=get&id=${encodeURIComponent(id)}&type=total&format=${format}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=get&id=
      <GreenParam>{values.publicId || "公開ID"}</GreenParam>
      &type=total&format=<GreenParam>{values.format || "json"}</GreenParam>
    </>
  ),
};

// Confirm Public ID step
const confirmIdStep: StepConfig = {
  id: "confirmId",
  title: "◆公開IDを再確認したいときは？◆",
  isOwnerStep: true,
  fields: [COMMON_FIELDS.url, COMMON_FIELDS.token],
  buttonText: "公開ID確認",
  handlerKey: "handleConfirmId",
  responseKey: "confirmIdResponse",
  buildApiUrl: (values) => {
    const url = values.url || "サイトURL";
    const token = values.token || "オーナートークン";
    return `${API_BASE}${ENDPOINT}?action=lookup&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=lookup&url=
      <GreenParam>{values.url || "サイトURL"}</GreenParam>
      &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
    </>
  ),
};

// Increment step
const incrementStep: StepConfig = {
  id: "increment",
  title: "◆カウントを増やしたいときは？◆",
  description:
    "同じ人は1日1回だけ数えます。&format=（json・text・image、省略時 json）と、&type=・&theme=・&digits= も指定できます（type= が効くのは text と image だけ）。<img> に image 形式の URL を書けば、表示と同時にカウントします。",
  fields: [{ ...COMMON_FIELDS.publicId, required: true }],
  buttonText: "カウント+1",
  handlerKey: "handleIncrement",
  responseKey: "incrementResponse",
  buildApiUrl: (values) => {
    const id = values.publicId || "公開ID";
    return `${API_BASE}${ENDPOINT}?action=increment&id=${encodeURIComponent(id)}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=increment&id=
      <GreenParam>{values.publicId || "公開ID"}</GreenParam>
    </>
  ),
};

// Get step
const getStep: StepConfig = {
  id: "get",
  title: "◆カウントデータを取得したいときは？◆",
  fields: [{ ...COMMON_FIELDS.publicId }],
  buttonText: "データ取得",
  handlerKey: "handleGet",
  responseKey: "getResponse",
  buildApiUrl: (values) => {
    const id = values.publicId || "公開ID";
    return `${API_BASE}${ENDPOINT}?action=get&id=${encodeURIComponent(id)}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=get&id=
      <GreenParam>{values.publicId || "公開ID"}</GreenParam>
    </>
  ),
};

// Set step
const setStep: StepConfig = {
  id: "set",
  title: "◆カウント値を設定したいときは？◆",
  isOwnerStep: true,
  fields: [
    COMMON_FIELDS.url,
    COMMON_FIELDS.token,
    {
      name: "setValue",
      label: "設定値",
      type: "number",
      placeholder: "0",
      required: true,
      width: "20%",
    },
  ],
  buttonText: "値を設定",
  handlerKey: "handleSet",
  responseKey: "setResponse",
  description:
    "※カウント値を直接設定します。set は非推奨です。下の設定更新（update）の value でも同じことができます。",
  buildApiUrl: (values) => {
    const url = values.url || "サイトURL";
    const token = values.token || "オーナートークン";
    const setValue = values.setValue || "0";
    return `${API_BASE}${ENDPOINT}?action=set&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}&value=${setValue}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=set&url=
      <GreenParam>{values.url || "サイトURL"}</GreenParam>
      &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
      &value=<GreenParam>{values.setValue || "0"}</GreenParam>
    </>
  ),
};

// Update Settings step
const updateSettingsStep: StepConfig = {
  id: "updateSettings",
  title: "◆設定更新◆",
  isOwnerStep: true,
  description:
    "カウンター値（value）と Webhook URL を更新します。どちらか一方は必須です。&webhookUrl= を空にすると解除します。",
  fields: [
    COMMON_FIELDS.url,
    COMMON_FIELDS.token,
    {
      name: "updateValue",
      label: "カウンター値",
      type: "number",
      placeholder: "変更しない",
      width: "20%",
    },
    {
      name: "webhookUrl",
      label: "Webhook URL",
      type: "url",
      placeholder: "https://example.com/webhook",
    },
  ],
  buttonText: "設定更新",
  handlerKey: "handleUpdateSettings",
  responseKey: "updateSettingsResponse",
  buildApiUrl: (values) => {
    const url = values.url || "サイトURL";
    const token = values.token || "オーナートークン";
    const webhookUrl = values.webhookUrl;
    let apiUrl = `${API_BASE}${ENDPOINT}?action=update&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    if (values.updateValue) apiUrl += `&value=${values.updateValue}`;
    if (webhookUrl) apiUrl += `&webhookUrl=${encodeURIComponent(webhookUrl)}`;
    return apiUrl;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=update&url=
      <GreenParam>{values.url || "サイトURL"}</GreenParam>
      &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
      {values.updateValue && (
        <>
          &value=<GreenParam>{values.updateValue}</GreenParam>
        </>
      )}
      {values.webhookUrl && (
        <>
          &webhookUrl=<GreenParam>{values.webhookUrl}</GreenParam>
        </>
      )}
    </>
  ),
};

// Delete step
const deleteStep: StepConfig = {
  id: "delete",
  title: "◆カウンターを削除したいときは？◆",
  isOwnerStep: true,
  fields: [COMMON_FIELDS.url, COMMON_FIELDS.token],
  buttonText: "削除",
  buttonVariant: "danger",
  handlerKey: "handleDelete",
  responseKey: "deleteResponse",
  warningMessage: (
    <p style={{ color: "#ff0000", fontWeight: "bold" }}>
      ※削除すると復元できません。十分にご注意ください。
    </p>
  ),
  buildApiUrl: (values) => {
    const url = values.url || "サイトURL";
    const token = values.token || "オーナートークン";
    return `${API_BASE}${ENDPOINT}?action=delete&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
  },
  buildApiUrlDisplay: (values) => (
    <>
      {API_BASE}
      {ENDPOINT}?action=delete&url=
      <GreenParam>{values.url || "サイトURL"}</GreenParam>
      &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
    </>
  ),
};

export const counterSteps: StepConfig[] = [
  createStep,
  displayStep,
  confirmIdStep,
  incrementStep,
  getStep,
  setStep,
  ownerGetStep(
    "/visit",
    "url と token で取得すると、各期間のカウントに加えて settings.webhookUrl も返ります。"
  ),
  sumByPrefixStep("/visit", "カウント"),
  updateSettingsStep,
  deleteStep,
];
