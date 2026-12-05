(function () {
  window.localSmartPreScan = function (files) {
    const budgetPerFile = Math.max(1200, Math.floor(5800 / Math.max(1, files.length)));
    return files.map((f) => {
      const raw = String(f.content || "");
      const lines = raw.split("\n");
      const localFindings = [];
      let braceBalance = 0;

      lines.forEach((line, idx) => {
        const lineNo = idx + 1;
        for (const ch of line) {
          if (ch === "{") braceBalance++;
          if (ch === "}") braceBalance--;
        }
        if (/\.innerHTML\s*=/.test(line) && !/DOMPurify|sanitize/i.test(line)) {
          localFindings.push(`سطر ${lineNo}: استخدام innerHTML بدون تعقيم (احتمال XSS)`);
        }
        if (/\.src\s*=/.test(line) && /(Inp|Input|link)/i.test(line)) {
          localFindings.push(`سطر ${lineNo}: إسناد .src إلى عنصر إدخال أو رابط غير مفحوص`);
        }
        if (/supabase\.from\(/.test(line)) {
          localFindings.push(`سطر ${lineNo}: استعلام قاعدة بيانات (${line.trim().slice(0, 75)})`);
        }
      });

      if (braceBalance !== 0) {
        localFindings.unshift(`تنبيه صياغي: عدم تطابق الأقواس المعقوفة {} (الفرق: ${braceBalance})`);
      }

      const compactCode = raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/\n\s*\n+/g, "\n")
        .trim()
        .slice(0, budgetPerFile);

      const header = localFindings.length
        ? `[مؤشرات الفحص المحلي السريع]\n- ${localFindings.slice(0, 8).join("\n- ")}\n\n[الكود المضغوط]\n`
        : `[الكود المضغوط]\n`;

      return {
        name: f.name,
        content: (header + compactCode).slice(0, budgetPerFile + 450),
      };
    });
  };

  window.runLightningCouncil = async function ({ endpoint, headers, mode, content, files, onPartial, onFinal }) {
    const preScannedFiles = Array.isArray(files) && files.length > 0 ? window.localSmartPreScan(files) : [];

    const fastPromise = fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode, content, files: preScannedFiles, target: "fast" }),
    }).then((r) => r.json());

    const deepPromise = fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode, content, files: preScannedFiles, target: "deep" }),
    })
      .then((r) => r.json())
      .catch(() => null);

    const fastData = await fastPromise;
    if (fastData && !fastData.error && typeof onPartial === "function") {
      onPartial(fastData);
    }

    const deepData = await deepPromise;
    if (!deepData || deepData.error) {
      if (typeof onFinal === "function") onFinal(fastData);
      return fastData;
    }

    const merged = {
      orchestrator: {
        name: "Local AST + Lightning Council",
        summary: `اكتمل الفحص المزدوج الفوري (${(fastData.members || []).filter((m) => m.participated).length + (deepData.members || []).filter((m) => m.participated).length} أعضاء نشطين).`,
      },
      members: [...(fastData.members || []), ...(deepData.members || [])],
      judgeName: fastData.judgeName || deepData.judgeName,
      finalAudit: {
        auditorName: deepData.judgeName || fastData.judgeName,
        adjusted: Boolean(fastData?.verdict?.clean_code || deepData?.verdict?.clean_code),
        note: "تم دمج التحليل الفوري مع التدقيق العميق بنجاح.",
      },
      verdict: {
        confirmed_errors: Array.from(
          new Set([...(fastData?.verdict?.confirmed_errors || []), ...(deepData?.verdict?.confirmed_errors || [])])
        ),
        additional_notes: Array.from(
          new Set([...(fastData?.verdict?.additional_notes || []), ...(deepData?.verdict?.additional_notes || [])])
        ),
        clean_code: fastData?.verdict?.clean_code || deepData?.verdict?.clean_code || "",
      },
    };

    if (typeof onFinal === "function") onFinal(merged);
    return merged;
  };
})();