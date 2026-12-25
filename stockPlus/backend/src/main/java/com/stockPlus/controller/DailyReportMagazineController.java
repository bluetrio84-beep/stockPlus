package com.stockPlus.controller;

import com.stockPlus.service.DailyReportMagazineService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin/magazine")
@RequiredArgsConstructor
public class DailyReportMagazineController {

    private final DailyReportMagazineService magazineService;

    @GetMapping
    public Map<String, Object> getMagazine(@RequestParam(required = false) String date) {
        return magazineService.getMagazine(date);
    }

    @GetMapping("/dates")
    public List<Map<String, Object>> getAvailableDates() {
        return magazineService.getAvailableDates();
    }

    @PostMapping("/generate")
    public Map<String, Object> generateMagazine(@RequestParam(required = false) String date) {
        return magazineService.startGenerateAsync(date);
    }

    @GetMapping("/status")
    public Map<String, Object> getGenerateStatus(@RequestParam(required = false) String date) {
        return magazineService.getGenerateStatus(date);
    }

    @PostMapping("/blog-draft")
    public Map<String, Object> createBlogDraft(@RequestBody(required = false) Map<String, String> payload) {
        String date = payload != null ? payload.get("date") : null;
        return magazineService.createBlogDraft(date);
    }
}
