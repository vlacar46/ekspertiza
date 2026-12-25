package com.ekspertizacamera.poc.data

object LocalStates {
    const val PENDING = "PENDING"
    const val UPLOADING = "UPLOADING"
    const val WAITING = "WAITING"
    const val ASSIGNED = "ASSIGNED"
    const val FAILED = "FAILED"
}

data class CaptureTarget(val id: String, val orderNo: String)

data class TargetInfo(val id: String, val orderNo: String, val openedAt: String?)

data class BridgeStatus(
    val bridgeId: String,
    val name: String?,
    val activeTarget: TargetInfo?,
    val serverTime: String?,
)

data class ServerPhoto(
    val photoId: String,
    val state: String,
    val orderNo: String?,
    val offset: Long,
    val size: Long,
    val sha256: String?,
    val reason: String?,
    val duplicateAck: Boolean,
)

data class PairingConfig(
    val bridgeId: String,
    val bridgeName: String,
    val host: String,
    val port: Int,
    val serverPin: String,
    val deviceId: String,
    val deviceName: String,
    val clientCertPem: String,
)

data class PhotoRecord(
    val id: String,
    val fileName: String,
    val sha256: String,
    val size: Long,
    val width: Int,
    val height: Int,
    val capturedAt: Long,
    /** Current local grouping: an order number, or null for "Nedodeljene". */
    val orderNo: String?,
    /** Order that was active when the shutter was pressed; kept for audit. */
    val captureOrderNo: String?,
    /** Target active at capture time; null means the photo was born unassigned. */
    val targetId: String?,
    val state: String,
    val offset: Long,
    val serverState: String?,
    val serverOrderNo: String?,
    val serverReason: String?,
    val lastError: String?,
    val attempts: Int,
    val updatedAt: Long,
    val completedAt: Long?,
)

data class PairingOffer(
    val bridgeId: String,
    val host: String,
    val port: Int,
    val serverPin: String,
    val token: String,
    val bridgeName: String,
)
