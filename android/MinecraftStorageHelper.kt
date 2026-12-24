package com.mcpack.importer.storage

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.documentfile.provider.DocumentFile
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipInputStream

/**
 * Android 9+ (API 28+) storage permission handler and safe .mcpack copier.
 *
 * Handles:
 *  - Android 9 - 10 (API 28 - 29): READ/WRITE_EXTERNAL_STORAGE + direct atomic copy
 *    into /storage/emulated/0/games/com.mojang/<subfolder>/
 *  - Android 11+ (API 30+): Scoped Storage via SAF ACTION_OPEN_DOCUMENT_TREE
 *    (persisted URI permission) targeting Android/data/com.mojang.minecraftpe/files/games/com.mojang,
 *    plus optional MANAGE_EXTERNAL_STORAGE check.
 */
class MinecraftStorageHelper(private val activity: Activity) {

    companion object {
        const val REQ_LEGACY_STORAGE = 4101
        const val REQ_SAF_TREE = 4102
        const val REQ_ALL_FILES = 4103

        private const val PREFS_NAME = "mcpack_storage_prefs"
        private const val KEY_SAF_TREE_URI = "saf_minecraft_tree_uri"
        private const val LEGACY_ROOT = "/storage/emulated/0/games/com.mojang"
        private const val MAX_COPY_BYTES = 500L * 1024L * 1024L // 500 MB

        private val ALLOWED_SUBFOLDERS = setOf(
            "resource_packs",
            "behavior_packs",
            "skin_packs",
            "minecraftWorlds"
        )

        private val ALLOWED_EXTENSIONS = setOf(
            ".mcpack",
            ".mcaddon",
            ".mcworld",
            ".mctemplate"
        )
    }

    private val prefs by lazy {
        activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    /**
     * Checks whether the app currently has permission to read & copy .mcpack files
     * into Minecraft's folder for the running Android version.
     */
    fun checkPermission(): JSONObject {
        val sdk = Build.VERSION.SDK_INT
        val result = JSONObject()
        result.put("apiLevel", sdk)

        if (sdk < Build.VERSION_CODES.P) {
            return result
                .put("granted", false)
                .put("mode", "unsupported")
                .put("canWriteMinecraftDir", false)
                .put("message", "Yêu cầu Android 9 (API 28) trở lên.")
        }

        // Android 9 - 10 (API 28 - 29): Legacy external storage runtime permission
        if (sdk <= Build.VERSION_CODES.Q) {
            val readOk = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
            val writeOk = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
            val granted = readOk && writeOk

            return result
                .put("granted", granted)
                .put("mode", "legacy_runtime")
                .put("canWriteMinecraftDir", granted)
                .put("persistedUri", LEGACY_ROOT)
                .put(
                    "message",
                    if (granted) "Đã có quyền đọc/ghi games/com.mojang."
                    else "Cần cấp quyền READ/WRITE_EXTERNAL_STORAGE."
                )
        }

        // Android 11+ (API 30+): Prefer persisted SAF tree URI (Play-safe)
        val savedUriStr = prefs.getString(KEY_SAF_TREE_URI, null)
        if (!savedUriStr.isNullOrBlank()) {
            val uri = Uri.parse(savedUriStr)
            val persisted = activity.contentResolver.persistedUriPermissions.any {
                it.uri == uri && it.isReadPermission && it.isWritePermission
            }
            if (persisted) {
                val doc = DocumentFile.fromTreeUri(activity, uri)
                if (doc != null && doc.exists() && doc.canWrite()) {
                    return result
                        .put("granted", true)
                        .put("mode", "saf_tree")
                        .put("canWriteMinecraftDir", true)
                        .put("persistedUri", savedUriStr)
                        .put("message", "Đã có quyền ghi qua SAF.")
                }
            }
        }

        // Optional MANAGE_EXTERNAL_STORAGE fallback (sideload / non-Play builds)
        if (Environment.isExternalStorageManager()) {
            return result
                .put("granted", true)
                .put("mode", "all_files")
                .put("canWriteMinecraftDir", true)
                .put("persistedUri", "/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang")
                .put("message", "Đã có quyền quản lý tất cả tệp (All Files).")
        }

        return result
            .put("granted", false)
            .put("mode", "saf_tree")
            .put("canWriteMinecraftDir", false)
            .put("message", "Cần cấp quyền thư mục games/com.mojang qua SAF trên Android 11+.")
    }

    /**
     * Launches the appropriate system permission prompt for the running Android version.
     */
    fun requestPermission(preferredMode: String? = null) {
        val sdk = Build.VERSION.SDK_INT
        if (sdk < Build.VERSION_CODES.P) return

        if (sdk <= Build.VERSION_CODES.Q) {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(
                    Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                ),
                REQ_LEGACY_STORAGE
            )
            return
        }

        if (preferredMode == "all_files" && !Environment.isExternalStorageManager()) {
            val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                data = Uri.parse("package:${activity.packageName}")
            }
            activity.startActivityForResult(intent, REQ_ALL_FILES)
            return
        }

        // SAF ACTION_OPEN_DOCUMENT_TREE pre-hinted at Minecraft's data folder
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
            )
            val initialUri = DocumentsContract.buildDocumentUri(
                "com.android.externalstorage.documents",
                "primary:Android/data/com.mojang.minecraftpe/files/games/com.mojang"
            )
            putExtra(DocumentsContract.EXTRA_INITIAL_URI, initialUri)
        }
        activity.startActivityForResult(intent, REQ_SAF_TREE)
    }

    /**
     * Call from Activity.onActivityResult to persist the granted SAF URI permission.
     */
    fun handleSafTreeResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQ_SAF_TREE || resultCode != Activity.RESULT_OK) return false
        val uri = data?.data ?: return false
        val takeFlags = (data.flags) and (
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        )
        return try {
            activity.contentResolver.takePersistableUriPermission(uri, takeFlags)
            prefs.edit().putString(KEY_SAF_TREE_URI, uri.toString()).apply()
            true
        } catch (_: SecurityException) {
            false
        }
    }

    /**
     * Validates filename (prevents path traversal), checks allowed extensions,
     * verifies ZIP magic header + non-empty zip stream, then copies atomically.
     */
    fun copyMcpackSafely(
        rawFileName: String,
        subfolder: String,
        bytes: ByteArray,
        overwrite: Boolean = false
    ): JSONObject {
        val status = checkPermission()
        if (!status.optBoolean("granted", false) || !status.optBoolean("canWriteMinecraftDir", false)) {
            return errorJson("PERMISSION_DENIED", "Chưa có quyền truy cập lưu trữ Android.")
        }

        if (subfolder !in ALLOWED_SUBFOLDERS) {
            return errorJson("INVALID_PATH", "Thư mục đích không hợp lệ.")
        }

        val safeName = sanitizeFileName(rawFileName)
            ?: return errorJson("INVALID_PATH", "Tên tệp .mcpack không hợp lệ.")

        if (bytes.isEmpty() || bytes.size.toLong() > MAX_COPY_BYTES) {
            return errorJson(
                if (bytes.isEmpty()) "INVALID_FILE" else "FILE_TOO_LARGE",
                if (bytes.isEmpty()) "Tệp trống." else "Tệp vượt quá giới hạn 500 MB."
            )
        }

        if (!isValidZipArchive(bytes)) {
            return errorJson("INVALID_FILE", "Tệp không phải gói nén ZIP/MCPack hợp lệ.")
        }

        return when (status.optString("mode")) {
            "legacy_runtime" -> copyLegacyAtomic(File(LEGACY_ROOT, subfolder), safeName, bytes, overwrite)
            "saf_tree" -> {
                val uriStr = status.optString("persistedUri", "")
                copyViaSaf(Uri.parse(uriStr), subfolder, safeName, bytes, overwrite)
            }
            "all_files" -> {
                val root = File("/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang")
                copyLegacyAtomic(File(root, subfolder), safeName, bytes, overwrite)
            }
            else -> errorJson("PERMISSION_DENIED", "Phiên bản Android chưa được hỗ trợ.")
        }
    }

    private fun copyLegacyAtomic(
        targetDir: File,
        safeName: String,
        bytes: ByteArray,
        overwrite: Boolean
    ): JSONObject {
        return try {
            if (!targetDir.exists() && !targetDir.mkdirs()) {
                return errorJson("DIR_NOT_FOUND", "Không thể tạo thư mục đích Minecraft.")
            }

            // Ensure resolved path stays strictly inside targetDir
            val finalFile = if (overwrite) {
                File(targetDir, safeName)
            } else {
                resolveUniqueLegacyFile(targetDir, safeName)
            }
            val canonicalDir = targetDir.canonicalPath + File.separator
            if (!finalFile.canonicalPath.startsWith(canonicalDir)) {
                return errorJson("INVALID_PATH", "Phát hiện đường dẫn không an toàn.")
            }

            val tempFile = File(targetDir, ".${finalFile.name}.tmp")
            FileOutputStream(tempFile).use { out ->
                out.write(bytes)
                out.fd.sync()
            }

            if (tempFile.length() != bytes.size.toLong()) {
                tempFile.delete()
                return errorJson("IO_ERROR", "Kích thước tệp tạm không khớp.")
            }

            if (overwrite && finalFile.exists()) {
                finalFile.delete()
            }
            if (!tempFile.renameTo(finalFile)) {
                tempFile.copyTo(finalFile, overwrite = true)
                tempFile.delete()
            }

            if (finalFile.length() != bytes.size.toLong()) {
                return errorJson("IO_ERROR", "Không thể xác minh tệp sau khi sao chép.")
            }

            JSONObject()
                .put("ok", true)
                .put("destinationPath", finalFile.absolutePath)
                .put("bytesWritten", finalFile.length())
        } catch (e: Exception) {
            errorJson("IO_ERROR", "Lỗi ghi tệp: ${e.message ?: "Không xác định"}")
        }
    }

    private fun copyViaSaf(
        treeUri: Uri,
        subfolder: String,
        safeName: String,
        bytes: ByteArray,
        overwrite: Boolean
    ): JSONObject {
        return try {
            val rootDoc = DocumentFile.fromTreeUri(activity, treeUri)
                ?: return errorJson("DIR_NOT_FOUND", "Không mở được thư mục SAF.")

            val targetDir = if (rootDoc.name.equals(subfolder, ignoreCase = true)) {
                rootDoc
            } else {
                rootDoc.findFile(subfolder)
                    ?: rootDoc.createDirectory(subfolder)
                    ?: return errorJson("DIR_NOT_FOUND", "Không thể tạo thư mục $subfolder.")
            }

            val finalName = if (overwrite) {
                targetDir.findFile(safeName)?.delete()
                safeName
            } else {
                resolveUniqueSafName(targetDir, safeName)
            }

            val targetFile = targetDir.createFile("application/octet-stream", finalName)
                ?: return errorJson("IO_ERROR", "Không thể tạo tệp mới trong SAF.")

            activity.contentResolver.openOutputStream(targetFile.uri, "wt")?.use { out ->
                out.write(bytes)
                out.flush()
            } ?: return errorJson("IO_ERROR", "Không mở được luồng ghi SAF.")

            val written = targetFile.length()
            if (written > 0 && written != bytes.size.toLong()) {
                targetFile.delete()
                return errorJson("IO_ERROR", "Kích thước tệp SAF không khớp với bản gốc.")
            }

            JSONObject()
                .put("ok", true)
                .put("destinationPath", "${targetDir.name}/$finalName")
                .put("bytesWritten", bytes.size)
        } catch (e: Exception) {
            errorJson("IO_ERROR", "Lỗi SAF: ${e.message ?: "Không xác định"}")
        }
    }

    private fun sanitizeFileName(raw: String): String? {
        if (raw.contains('\u0000')) return null
        val base = raw.replace('\\', '/').substringAfterLast('/').trim()
        if (base.isEmpty() || base == "." || base == "..") return null
        val dot = base.lastIndexOf('.')
        if (dot <= 0) return null
        val ext = base.substring(dot).lowercase()
        if (ext !in ALLOWED_EXTENSIONS) return null
        val stem = base.substring(0, dot)
            .replace(Regex("[^a-zA-Z0-9._\\- ]"), "_")
            .trim()
            .take(80)
        if (stem.isEmpty()) return null
        return "$stem$ext"
    }

    private fun isValidZipArchive(bytes: ByteArray): Boolean {
        if (bytes.size < 4) return false
        val magicOk = bytes[0] == 0x50.toByte() &&
            bytes[1] == 0x4B.toByte() &&
            (
                (bytes[2] == 0x03.toByte() && bytes[3] == 0x04.toByte()) ||
                    (bytes[2] == 0x05.toByte() && bytes[3] == 0x06.toByte()) ||
                    (bytes[2] == 0x07.toByte() && bytes[3] == 0x08.toByte())
                )
        if (!magicOk) return false

        return try {
            ZipInputStream(bytes.inputStream()).use { zis ->
                // Check readable ZIP entry structure (prevents spoofed headers)
                zis.nextEntry != null
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveUniqueLegacyFile(dir: File, name: String): File {
        val dot = name.lastIndexOf('.')
        val stem = name.substring(0, dot)
        val ext = name.substring(dot)
        var candidate = File(dir, name)
        var i = 1
        while (candidate.exists() && i <= 50) {
            candidate = File(dir, "$stem ($i)$ext")
            i++
        }
        return candidate
    }

    private fun resolveUniqueSafName(dir: DocumentFile, name: String): String {
        val dot = name.lastIndexOf('.')
        val stem = name.substring(0, dot)
        val ext = name.substring(dot)
        var candidate = name
        var i = 1
        while (dir.findFile(candidate) != null && i <= 50) {
            candidate = "$stem ($i)$ext"
            i++
        }
        return candidate
    }

    private fun errorJson(code: String, message: String): JSONObject {
        return JSONObject()
            .put("ok", false)
            .put("errorCode", code)
            .put("message", message)
    }
}

/**
 * WebView @JavascriptInterface adapter matching `window.MCPackNativeBridge`
 * storage permission & safe copy methods.
 */
class MCPackStorageJsBridge(private val helper: MinecraftStorageHelper) {

    @JavascriptInterface
    fun checkStoragePermission(): String = helper.checkPermission().toString()

    @JavascriptInterface
    fun copyMcpackToMinecraft(
        fileName: String,
        subfolder: String,
        base64Data: String,
        overwrite: Boolean
    ): String {
        return try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            helper.copyMcpackSafely(fileName, subfolder, bytes, overwrite).toString()
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false)
                .put("errorCode", "INVALID_FILE")
                .put("message", "Dữ liệu Base64 không hợp lệ: ${e.message}")
                .toString()
        }
    }
}
