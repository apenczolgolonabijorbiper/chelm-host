# Host verified memory migration — contract 1

MemoryMigration {
  owner = ApplicationAdministrator
  runtime >= Node(24)
  states = [planned, exporting, importing, verifying, verified, activating, active, cancelled]
  canonicalAuthority = OriginalUntilVerifiedActivation

  invariants {
    PreserveInstanceAndStableRecordIdentities
    PreserveExactSourceBytesHistoryPolicyAndReceipts
    OriginalVerificationResultsAreNeverNewChecks
    SnapshotAliasesAreProvenanceNotPhysicalIdentity
    OneCanonicalProviderAndNoImplicitFallback
    NoAutomaticCleanupResetReanalysisOrConsumerMigration
  }

  Plan(target) {
    RequireApprovedProviderHarnessAndSupportedTarget()
    DrainLeasesAssignmentsDraftsRecoveryAndLearning()
    AuditSourceAndInventoryHostReferences()
    PreflightLogicalLimitsJSONEnvelopeAndDiskSpace()
    ReportCountsEstimatesLimitsAndRecovery()
  }

  Start(target) {
    Plan(target)
    PersistAdministrativeWriterGate()
    FenceCurrentAndRetiredAdapterWriters()
    CopyCompleteSourceInstanceGitHistoryAndHostReferences()
    IfSQLite { CaptureStandaloneCommittedWALAwareBackup() }
    StreamChecksummedVersionedLogicalExport()
    ImportIntoSeparateStagingDestination()
    PreserveEveryRetainedSQLiteSnapshotAndOriginalGitHistory()
    Verify()
  }

  Verify() {
    CheckStreamChecksumAndSealedControlImage()
    ForEachTransferredSnapshot {
      AuditWithPublicHarness()
      CompareFullLogicalDigestExactEvidenceAndCounts()
    }
    RefuseStaleOrIncompatibleDestination()
  }

  Activate() {
    Require(verified)
    RecheckSourcePackageControlDataAndHostReferenceIdentity()
    Verify()
    PersistCopiedFilesAndCutoverIntentBeforeConfigChange()
    ReplayableSwitch(Config, Authority, RetiredWriterFences)
    MarkActiveOnlyWhenBothConfigAndAuthorityAgree()
    RetainOriginalAndBackupsIndefinitely()
  }

  Resume() {
    RequireUnchangedSourceAndPreActivationState()
    RebuildOnlyOwnedIsolatedStaging()
    Verify()
  }
  Recover() {
    RequireRecordedVerifiedActivationIntent()
    BlockOrdinaryStartupUntilTargetReverifiedAndSwitchComplete()
    ReturnSameActiveIdentityOnResponseLossRetry()
  }
  Cancel() = BeforeActivationOnly(ReopenOriginalAndRetainArtifacts)
  Rollback() = NewVerifiedReverseMigrationFromCurrentCanonicalState

  SQLiteRuntime {
    GitOwnsIntakeGuidanceAndControlLeases
    SQLiteAloneOwnsSemanticMemory
    RecheckLivePolicySourceLeaseAndControlHEADInsidePublicationFence
    RecoverDurableSQLReceiptBeforeSettlingControlLease
    UseHarnessValidatorsForAuthorizedLearning
    RetainedSnapshotsRemainReadOnlyAcrossProviderChanges
  }
}
