function env(name, fallback = "") {
  const value = process.env[name];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

const baseUrl = env("LOCAL_API_BASE_URL", "http://localhost:80/api/v1");

const users = [
  {
    role: "owner",
    email: env("LOCAL_OWNER_EMAIL", "owner@local.test"),
    password: env("LOCAL_OWNER_PASSWORD", "Owner#12345"),
    nextPassword: env("LOCAL_OWNER_PASSWORD", "Owner#12345"),
    deviceId: env("OPS_DEVICE_ID_OWNER", "ops-owner-local")
  },
  {
    role: "sales",
    email: env("LOCAL_SALES_EMAIL", "sales@local.test"),
    password: env("LOCAL_SALES_TEMP_PASSWORD", "Sales#12345"),
    nextPassword: env("LOCAL_SALES_PASSWORD", "Sales#12345!"),
    deviceId: env("OPS_DEVICE_ID_SALES", "ops-sales-local")
  },
  {
    role: "merchant",
    email: env("LOCAL_MERCHANT_EMAIL", "merchant@local.test"),
    password: env("LOCAL_MERCHANT_TEMP_PASSWORD", "Merchant#12345"),
    nextPassword: env("LOCAL_MERCHANT_PASSWORD", "Merchant#12345!"),
    deviceId: env("OPS_DEVICE_ID_MERCHANT", "ops-merchant-local")
  }
];

async function postJson(path, payload, accessToken) {
  const response = await fetch(`${baseUrl}/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
    },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status} on ${path}: ${JSON.stringify(data)}`
    );
  }

  return data;
}

async function loginWithPassword({ email, password, deviceId }) {
  return postJson("auth/login", {
    email,
    password,
    device_id: deviceId,
    app_scope: "ops"
  });
}

async function ensurePasswordReady(user) {
  const firstLogin = await loginWithPassword({
    email: user.email,
    password: user.password,
    deviceId: user.deviceId
  });

  let activePassword = user.password;
  if (firstLogin.must_change_password === true) {
    await postJson(
      "auth/password/change",
      {
        current_password: user.password,
        new_password: user.nextPassword
      },
      firstLogin.access_token
    );
    activePassword = user.nextPassword;
  }

  const readyLogin = await loginWithPassword({
    email: user.email,
    password: activePassword,
    deviceId: user.deviceId
  });

  return {
    role: user.role,
    email: user.email,
    active_password: activePassword,
    device_id: user.deviceId,
    user_id: readyLogin.user?.id ?? "",
    must_change_password: readyLogin.must_change_password === true,
    access_token: readyLogin.access_token ?? "",
    refresh_token: readyLogin.refresh_token ?? ""
  };
}

async function main() {
  console.log(`Issuing ops tokens via ${baseUrl}`);
  const results = [];
  for (const user of users) {
    const tokenSet = await ensurePasswordReady(user);
    results.push(tokenSet);
  }

  for (const item of results) {
    const role = item.role.toUpperCase();
    console.log("");
    console.log(`[${role}]`);
    console.log(`email=${item.email}`);
    console.log(`password=${item.active_password}`);
    console.log(`user_id=${item.user_id}`);
    console.log(`device_id=${item.device_id}`);
    console.log(`access_token=${item.access_token}`);
    console.log(`refresh_token=${item.refresh_token}`);
  }

  console.log("");
  console.log("JSON:");
  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error("local-ops-tokens failed:", error.message);
  process.exitCode = 1;
});
