import { GreenParam } from "../../components/ApiUrlDisplay";
import { API_BASE, COMMON_FIELDS, type StepConfig } from "../commonSteps";

/** オーナーモードの get（url + token）。公開IDでの get に無い設定も返る */
export function ownerGetStep(endpoint: string, description: string): StepConfig {
  return {
    id: "ownerGet",
    title: "◆設定も取得したいときは？◆",
    description,
    isOwnerStep: true,
    fields: [COMMON_FIELDS.url, COMMON_FIELDS.token],
    buttonText: "設定込みで取得",
    handlerKey: "handleOwnerGet",
    responseKey: "ownerGetResponse",
    buildApiUrl: (values) => {
      const url = values.url || "サイトURL";
      const token = values.token || "オーナートークン";
      return `${API_BASE}${endpoint}?action=get&url=${encodeURIComponent(url)}&token=${encodeURIComponent(token)}`;
    },
    buildApiUrlDisplay: (values) => (
      <>
        {API_BASE}
        {endpoint}?action=get&url=
        <GreenParam>{values.url || "サイトURL"}</GreenParam>
        &token=<GreenParam>{values.token || "オーナートークン"}</GreenParam>
      </>
    ),
  };
}

/** ID prefix が一致するものの合計 */
export function sumByPrefixStep(endpoint: string, subject: string): StepConfig {
  return {
    id: "sumByPrefix",
    title: `◆${subject}をまとめて合計したいときは？◆`,
    description: `公開IDが指定の文字列（prefix）で始まるものの${subject}を合計します。prefix に使えるのは英数字・ハイフン・アンダースコアです。`,
    fields: [
      {
        name: "prefix",
        label: "ID prefix",
        type: "text",
        placeholder: "mysite",
        required: true,
        width: "40%",
      },
    ],
    buttonText: "合計を取得",
    handlerKey: "handleSumByPrefix",
    responseKey: "sumByPrefixResponse",
    buildApiUrl: (values) =>
      `${API_BASE}${endpoint}?action=sumByPrefix&prefix=${encodeURIComponent(values.prefix || "prefix")}`,
    buildApiUrlDisplay: (values) => (
      <>
        {API_BASE}
        {endpoint}?action=sumByPrefix&prefix=
        <GreenParam>{values.prefix || "prefix"}</GreenParam>
      </>
    ),
  };
}
