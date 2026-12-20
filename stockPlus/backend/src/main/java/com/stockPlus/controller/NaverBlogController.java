package com.stockPlus.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stockPlus.domain.UserNote;
import com.stockPlus.mapper.UserNoteMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/naver-blog")
@RequiredArgsConstructor
public class NaverBlogController {

    private static final String SHARED_DIR = "/Projects/img/snapshots";
    private static final String COOKIES_FILE = SHARED_DIR + "/naver_cookies.json";

    private final UserNoteMapper userNoteMapper;
    private final ObjectMapper objectMapper;

    private String getCurrentUsrId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || "anonymousUser".equals(auth.getName())) {
            return "bluetrio";
        }
        return auth.getName();
    }

    @GetMapping("/status")
    public Map<String, Object> getStatus() {
        File f = new File(COOKIES_FILE);
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("configured", f.exists() && f.length() > 10);
        return res;
    }

    @PostMapping("/cookies")
    public Map<String, Object> saveCookies(@RequestBody Map<String, String> payload) {
        Map<String, Object> res = new LinkedHashMap<>();
        try {
            String nidAut = payload.getOrDefault("nidAut", "").replace("NID_AUT=", "").replace(";", "").trim();
            String nidSes = payload.getOrDefault("nidSes", "").replace("NID_SES=", "").replace(";", "").trim();
            if (nidAut.isEmpty() || nidSes.isEmpty()) {
                res.put("status", "ERROR");
                res.put("message", "NID_AUT와 NID_SES 값을 모두 입력해 주세요.");
                return res;
            }
            File dir = new File(SHARED_DIR);
            if (!dir.exists()) dir.mkdirs();

            Map<String, String> data = new LinkedHashMap<>();
            data.put("nidAut", nidAut);
            data.put("nidSes", nidSes);
            objectMapper.writeValue(new File(COOKIES_FILE), data);

            res.put("status", "SUCCESS");
            res.put("message", "네이버 세션 쿠키가 저장되었습니다.");
        } catch (Exception e) {
            res.put("status", "ERROR");
            res.put("message", "쿠키 저장 실패: " + e.getMessage());
        }
        return res;
    }

    @PostMapping("/draft/{noteId}")
    public Map<String, Object> createBlogDraft(@PathVariable Long noteId) {
        Map<String, Object> res = new LinkedHashMap<>();
        try {
            String usrId = getCurrentUsrId();
            UserNote note = userNoteMapper.findByIdAndUsrId(noteId, usrId);
            if (note == null) {
                res.put("status", "ERROR");
                res.put("message", "해당 투자일지를 찾을 수 없습니다.");
                return res;
            }

            File dir = new File(SHARED_DIR);
            if (!dir.exists()) dir.mkdirs();

            String draftFilename = "naver_draft_" + noteId + ".json";
            File draftFile = new File(SHARED_DIR + "/" + draftFilename);
            Map<String, String> draftData = new LinkedHashMap<>();
            draftData.put("title", note.getTitle() != null ? note.getTitle() : "투자일지");
            draftData.put("content", note.getContent() != null ? note.getContent() : "");
            objectMapper.writeValue(draftFile, draftData);

            ProcessBuilder pb = new ProcessBuilder(
                "docker", "exec", "stockplus-collector-1",
                "python3", "/app/naver_blog_draft.py", "/app/snapshots/" + draftFilename
            );
            pb.redirectErrorStream(true);
            Process process = pb.start();

            String lastLine = "";
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.trim().isEmpty()) lastLine = line.trim();
                }
            }
            process.waitFor();

            if (lastLine.startsWith("{")) {
                @SuppressWarnings("unchecked")
                Map<String, Object> parsed = objectMapper.readValue(lastLine, Map.class);
                return parsed;
            }

            res.put("status", "ERROR");
            res.put("message", lastLine.isEmpty() ? "임시저장 스크립트 응답 없음" : lastLine);
        } catch (Exception e) {
            res.put("status", "ERROR");
            res.put("message", "네이버 블로그 임시저장 실패: " + e.getMessage());
        }
        return res;
    }
}
