import { useState, type ReactNode } from "react";
import { translateError } from "../../utils/errorTranslations";

export interface BatchInput {
  name: string;
  label: string;
  multiline?: boolean;
  placeholder: string;
}

export interface BatchConfig {
  endpoint: string;
  action: string;
  title: string;
  description: ReactNode;
  inputs: BatchInput[];
  buttonText: string;
  bodyExample: string;
  // inputs はすべて必須。欠けていれば null を返す（送信しない）
  buildBody: (values: Record<string, string>) => object | null;
}

const inputStyle = {
  width: "100%",
  padding: "8px",
  fontFamily: "monospace",
  fontSize: "14px",
  border: "1px solid #666",
  boxSizing: "border-box" as const,
};

/** 配列を JSON body で送る POST 専用アクションの欄 */
export default function BatchSection({
  apiBase,
  config,
}: {
  apiBase: string;
  config: BatchConfig;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [response, setResponse] = useState("");
  const apiUrl = `${apiBase}${config.endpoint}?action=${config.action}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = config.buildBody(values);
    if (!body) {
      // 空白や区切り文字だけの入力は required をすり抜ける
      const labels = config.inputs.map((input) => input.label).join("、");
      setResponse(`入力が足りません: ${labels}`);
      return;
    }

    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (typeof json.error === "string") json.error = translateError(json.error);
      setResponse(JSON.stringify(json, null, 2));
    } catch (error) {
      setResponse(JSON.stringify({ error: String(error) }, null, 2));
    }
  };

  return (
    <div className="nostalgic-section">
      <p>
        <span className="nostalgic-section-title">
          <b>{config.title}</b>
        </span>
      </p>
      <p
        style={{
          backgroundColor: "#fff3cd",
          border: "1px solid #ffc107",
          padding: "8px 12px",
          marginBottom: "10px",
        }}
      >
        ⚠️ <b>POSTメソッド必須</b> - {config.description}
      </p>
      <form onSubmit={handleSubmit}>
        {config.inputs.map((input) => {
          const props = {
            value: values[input.name] || "",
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
              setValues({ ...values, [input.name]: e.target.value }),
            placeholder: input.placeholder,
            required: true,
          };
          return (
            <div key={input.name} style={{ marginBottom: "10px" }}>
              <label style={{ display: "block", marginBottom: "5px", fontWeight: "bold" }}>
                {input.label}:
                {input.multiline ? (
                  <textarea
                    {...props}
                    style={{ ...inputStyle, height: "80px", resize: "vertical" }}
                  />
                ) : (
                  <input {...props} type="text" style={inputStyle} />
                )}
              </label>
            </div>
          );
        })}
        <div style={{ marginBottom: "10px" }}>
          <button
            type="submit"
            style={{
              padding: "8px 16px",
              backgroundColor: "#2196F3",
              color: "#fff",
              border: "none",
              cursor: "pointer",
              fontWeight: "bold",
            }}
          >
            {config.buttonText}
          </button>
        </div>
      </form>
      <div style={{ marginBottom: "10px" }}>
        <p style={{ fontSize: "12px", color: "#666", marginBottom: "5px" }}>API URL:</p>
        <code
          style={{
            display: "block",
            backgroundColor: "#f0f0f0",
            padding: "8px",
            fontSize: "12px",
            wordBreak: "break-all",
          }}
        >
          POST {apiUrl}
          <br />
          Body: {config.bodyExample}
        </code>
      </div>
      {response && (
        <pre
          style={{
            backgroundColor: "#1e1e1e",
            color: "#d4d4d4",
            padding: "10px",
            overflow: "auto",
            fontSize: "12px",
            maxHeight: "200px",
          }}
        >
          {response}
        </pre>
      )}
    </div>
  );
}
