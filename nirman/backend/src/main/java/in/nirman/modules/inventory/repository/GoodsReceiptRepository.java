package in.nirman.modules.inventory.repository;

import in.nirman.modules.inventory.domain.DocumentWorkflow;
import in.nirman.modules.inventory.domain.GoodsReceipt;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface GoodsReceiptRepository extends JpaRepository<GoodsReceipt, UUID> {

    Optional<GoodsReceipt> findByIdAndOrgId(UUID id, UUID orgId);

    boolean existsByOrgIdAndSiteIdAndReceiptDateAndWorkflowStatusNot(
            UUID orgId, UUID siteId, LocalDate receiptDate, DocumentWorkflow status);

    /**
     * The duplicate-delivery check. Mirrors {@code uq_grn_vendor_invoice}: comparison is
     * case- and whitespace-insensitive, cancelled receipts are ignored, and the placeholder
     * bill numbers the field actually writes — "-", "NIL", "Local" — are excluded, because
     * treating those as invoice numbers would reject the second delivery of the day.
     */
    @Query("""
            SELECT g FROM GoodsReceipt g
            WHERE g.orgId = :orgId
              AND g.vendorId = :vendorId
              AND upper(trim(g.invoiceNumber)) = upper(trim(:invoiceNumber))
              AND g.workflowStatus <> in.nirman.modules.inventory.domain.DocumentWorkflow.CANCELLED
            """)
    List<GoodsReceipt> findSameInvoice(@Param("orgId") UUID orgId,
                                       @Param("vendorId") UUID vendorId,
                                       @Param("invoiceNumber") String invoiceNumber);

    /**
     * Everything one supplier delivered, newest first. Cancelled receipts are left out —
     * a voided delivery is one nobody claims happened, and it would make the history
     * disagree with the invoices he sent.
     */
    @Query("""
            SELECT g FROM GoodsReceipt g
            WHERE g.orgId = :orgId
              AND g.vendorId = :vendorId
              AND g.receiptDate >= COALESCE(:from, g.receiptDate)
              AND g.receiptDate <= COALESCE(:to, g.receiptDate)
              AND g.workflowStatus <> in.nirman.modules.inventory.domain.DocumentWorkflow.CANCELLED
            ORDER BY g.receiptDate DESC, g.grnNumber DESC
            """)
    List<GoodsReceipt> findForVendor(@Param("orgId") UUID orgId,
                                     @Param("vendorId") UUID vendorId,
                                     @Param("from") LocalDate from,
                                     @Param("to") LocalDate to);

    /**
     * The date bounds are coalesced against the column rather than written as
     * {@code :from IS NULL OR …}, for the reason ExpenseRepository#search gives: a bound that
     * appears only in its own null check reaches Postgres untyped, and the statement is refused
     * at prepare time whatever the value. The daily report's day list was the first caller to
     * pass them.
     */
    @Query("""
            SELECT g FROM GoodsReceipt g
            WHERE g.orgId = :orgId
              AND (:siteId IS NULL OR g.siteId = :siteId)
              AND (:storeId IS NULL OR g.storeId = :storeId)
              AND (:vendorId IS NULL OR g.vendorId = :vendorId)
              AND (:status IS NULL OR g.workflowStatus = :status)
              AND g.receiptDate >= COALESCE(:from, g.receiptDate)
              AND g.receiptDate <= COALESCE(:to, g.receiptDate)
              AND (:restricted = false OR g.siteId IN :siteIds)
            """)
    Page<GoodsReceipt> search(@Param("orgId") UUID orgId,
                              @Param("siteId") UUID siteId,
                              @Param("storeId") UUID storeId,
                              @Param("vendorId") UUID vendorId,
                              @Param("status") DocumentWorkflow status,
                              @Param("from") LocalDate from,
                              @Param("to") LocalDate to,
                              @Param("restricted") boolean restricted,
                              @Param("siteIds") Collection<UUID> siteIds,
                              Pageable pageable);
}
