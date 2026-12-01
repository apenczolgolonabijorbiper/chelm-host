# Chelm optional SQLite provider — storage contract 1

SQLiteMemoryProvider {
  scope = AuthorizedHostInstance
  runtime >= Node(24)
  semantics = VerifiedPublishedHarness.PublicMemoryContract(1, logicalVersion: 2)
  authority = OneCanonicalSQLiteDatabase

  invariants {
    NoDatabaseOrExecutableConfigFromAgentInput
    NoHarnessCognitiveAlgorithmChanges
    NoAutomaticProviderSelectionOrMigration
    NoJSONFallbackOrDualWrite
    PreserveExactSourceBytesAndQuotes
    PreservePolicyIdentityAndAuditProvenance
    RetainAllCommittedSnapshotsAndReceipts
    DerivedIndexesNeverBecomeKnowledgeAuthority
    NoSQLTransactionDuringAgentReasoning
  }

  Open(database, instance) {
    RequireNode24()
    VerifyPublishedHarnessIntegrityAndMemoryProviderFeature()
    BindDatabaseToExactAuthorizedInstance()
    RefuseUnknownDatabaseIdentityOrStorageVersion()
    Configure(WAL, foreignKeys, synchronous: FULL, extensionLoading: false)
  }

  Initialize(explicitLogicalState) {
    RequireUninitializedIsolatedStore()
    StageVersionedRecordsAndHashVerifiedChunkedEvidence()
    AuditWithPublicHarness()
    AtomicallyPublishOrRollbackWholeInitialState()
  }

  Read(snapshot, selector) {
    ResolveRetainedLogicalSequence(snapshot)
    UseIndexedIdentityTokensReferencesAndGroups(selector)
    BoundRecordsPerPage(100)
    BindCursor(snapshot, collection, selector, purpose)
    BoundEvidenceBytesPerPage(65536)
    VerifyEvidenceChunkHashes()
    NeverExportWholeMemoryForOrdinaryRead()
  }

  Prepare(change) {
    VerifySemanticWritesWithPublicHarness(change)
    BindIdempotencyToExactIntent()
    OverlayWritesOnImmutableBase()
    AuditAndSealWithPublicHarness()
    KeepDraftPrivateAndSQLTransactionClosed()
  }

  Publish(candidate) {
    RecomputeSemanticWrites()
    ValidateCandidateAndSealWithPublicHarness()
    BeginImmediateTransaction()
    RecoverExistingIdenticalReceiptOr {
      Recheck(BaseSnapshot, Policy, DurableLease, Expiry, ExactSourceReservation)
      RequireSynchronousHostLiveSourceAndPolicyFence()
      WriteSnapshotAndAllSemanticRecords()
      WriteProcessedSourceCompletionAndDurableReceipt()
      RemoveLease()
    }
    CommitAllOrRollbackAll()
    ReturnOriginalPublicationSnapshotOnRecovery()
  }

  Recover(idempotencyKey) = ExactDurableReceiptOrNull
  Abort(candidate) = DiscardPrivateDraftOnly
  Close() = DiscardPrivateDraftsAndCloseConnection
  RebuildIndexes() = DeriveExactHarnessSelectorsFromVersionedAuthoritativeRecords

  Acceptance {
    RunUnmodifiedHarnessProviderSuite()
    CompareLogicalRetrievalAndExactSelectorFixtures()
    TestSeparateConnectionsAndOldSnapshotCitations()
    ExitProcessBeforeAndAfterSQLCommitThenReopen()
    TestEvidenceCorruptionAndLeaseOwnership()
    MeasureSmallAndLargeFixturesAndIndexedReadPlans()
    RetainPlatformPackageAndCapacityEvidence()
    KeepRuntimeActivationAndMigrationInIssue(36)
  }
}
