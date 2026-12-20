// CPP2Rust Clang LibTooling AST Extractor (Schema v1.0)
// Emits a single valid JSON document matching native/schemas/clang_ast_v1.schema.json.
// Never emits mixed JSONL fragments. Requires LLVM/Clang development headers locally.

#include "clang/AST/ASTConsumer.h"
#include "clang/AST/ASTContext.h"
#include "clang/AST/Decl.h"
#include "clang/AST/DeclCXX.h"
#include "clang/AST/Expr.h"
#include "clang/AST/Stmt.h"
#include "clang/Basic/SourceManager.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/FrontendAction.h"
#include "clang/Tooling/CommonOptionsParser.h"
#include "clang/Tooling/Tooling.h"
#include "llvm/Support/CommandLine.h"
#include "llvm/Support/JSON.h"
#include "llvm/Support/raw_ostream.h"

#include <string>
#include <vector>

using namespace clang;
using namespace clang::tooling;

static llvm::cl::OptionCategory BridgeCategory("cpp2rust-clang-bridge options");

static llvm::json::Object makeSpan(const ASTContext& ctx, SourceRange range) {
  const SourceManager& sm = ctx.getSourceManager();
  PresumedLoc start = sm.getPresumedLoc(range.getBegin());
  PresumedLoc end = sm.getPresumedLoc(range.getEnd());
  llvm::json::Object obj;
  obj["file"] = start.isValid() ? start.getFilename() : "<unknown>";
  obj["line"] = start.isValid() ? static_cast<int64_t>(start.getLine()) : 1;
  obj["column"] = start.isValid() ? static_cast<int64_t>(start.getColumn()) : 1;
  if (end.isValid()) {
    obj["endLine"] = static_cast<int64_t>(end.getLine());
    obj["endColumn"] = static_cast<int64_t>(end.getColumn());
  }
  return obj;
}

static llvm::json::Object serializeType(QualType qt) {
  llvm::json::Object obj;
  qt = qt.getCanonicalType();
  obj["raw"] = qt.getAsString();
  bool isConst = qt.isConstQualified();
  int pointerDepth = 0;
  bool isRef = false;
  bool isRvalueRef = false;

  QualType cur = qt;
  while (cur->isPointerType() || cur->isReferenceType()) {
    if (cur->isLValueReferenceType()) {
      isRef = true;
      cur = cur->getPointeeType();
    } else if (cur->isRValueReferenceType()) {
      isRvalueRef = true;
      cur = cur->getPointeeType();
    } else if (cur->isPointerType()) {
      pointerDepth++;
      cur = cur->getPointeeType();
    }
    if (cur.isConstQualified()) isConst = true;
  }

  obj["base"] = cur.getUnqualifiedType().getAsString();
  obj["isConst"] = isConst;
  obj["pointerDepth"] = pointerDepth;
  obj["isRef"] = isRef;
  obj["isRvalueRef"] = isRvalueRef;
  obj["templateArgs"] = llvm::json::Array{};
  return obj;
}

static llvm::json::Object serializeExpr(const ASTContext& ctx, const Expr* expr) {
  llvm::json::Object out;
  if (!expr) {
    out["kind"] = "unsupported";
    out["reason"] = "Null expression node";
    return out;
  }
  expr = expr->IgnoreParenImpCasts();
  out["span"] = makeSpan(ctx, expr->getSourceRange());

  if (const auto* il = dyn_cast<IntegerLiteral>(expr)) {
    out["kind"] = "intLiteral";
    llvm::SmallString<32> buf;
    il->getValue().toString(buf, 10, true);
    out["text"] = std::string(buf.str());
    return out;
  }
  if (const auto* fl = dyn_cast<FloatingLiteral>(expr)) {
    out["kind"] = "floatLiteral";
    llvm::SmallString<32> buf;
    fl->getValue().toString(buf);
    out["text"] = std::string(buf.str());
    return out;
  }
  if (const auto* bl = dyn_cast<CXXBoolLiteralExpr>(expr)) {
    out["kind"] = "boolLiteral";
    out["text"] = bl->getValue() ? "true" : "false";
    return out;
  }
  if (const auto* sl = dyn_cast<StringLiteral>(expr)) {
    out["kind"] = "stringLiteral";
    out["text"] = sl->getString().str();
    return out;
  }
  if (const auto* dre = dyn_cast<DeclRefExpr>(expr)) {
    out["kind"] = "ident";
    out["text"] = dre->getNameInfo().getAsString();
    return out;
  }
  if (const auto* bo = dyn_cast<BinaryOperator>(expr)) {
    out["kind"] = "binary";
    out["op"] = bo->getOpcodeStr().str();
    out["left"] = serializeExpr(ctx, bo->getLHS());
    out["right"] = serializeExpr(ctx, bo->getRHS());
    return out;
  }
  if (const auto* uo = dyn_cast<UnaryOperator>(expr)) {
    out["kind"] = "unary";
    out["op"] = UnaryOperator::getOpcodeStr(uo->getOpcode()).str();
    out["operand"] = serializeExpr(ctx, uo->getSubExpr());
    return out;
  }
  if (const auto* ce = dyn_cast<CallExpr>(expr)) {
    out["kind"] = "call";
    out["callee"] = serializeExpr(ctx, ce->getCallee());
    llvm::json::Array args;
    for (const Expr* a : ce->arguments()) {
      args.push_back(serializeExpr(ctx, a));
    }
    out["args"] = std::move(args);
    return out;
  }
  if (const auto* me = dyn_cast<MemberExpr>(expr)) {
    out["kind"] = "member";
    out["object"] = serializeExpr(ctx, me->getBase());
    out["member"] = me->getMemberNameInfo().getAsString();
    return out;
  }
  if (const auto* ase = dyn_cast<ArraySubscriptExpr>(expr)) {
    out["kind"] = "index";
    out["object"] = serializeExpr(ctx, ase->getBase());
    out["right"] = serializeExpr(ctx, ase->getIdx());
    return out;
  }

  out["kind"] = "unsupported";
  out["text"] = expr->getStmtClassName();
  out["reason"] = std::string("Expression node not lowered in v1.0: ") + expr->getStmtClassName();
  return out;
}

static llvm::json::Object serializeStmt(const ASTContext& ctx, const Stmt* stmt) {
  llvm::json::Object out;
  if (!stmt) {
    out["kind"] = "unsupported";
    out["nodeKind"] = "NullStmt";
    out["reason"] = "Empty statement pointer";
    return out;
  }
  out["span"] = makeSpan(ctx, stmt->getSourceRange());

  if (const auto* cs = dyn_cast<CompoundStmt>(stmt)) {
    out["kind"] = "block";
    llvm::json::Array items;
    for (const Stmt* s : cs->body()) {
      items.push_back(serializeStmt(ctx, s));
    }
    out["stmts"] = std::move(items);
    return out;
  }
  if (const auto* ds = dyn_cast<DeclStmt>(stmt)) {
    if (ds->isSingleDecl()) {
      if (const auto* vd = dyn_cast<VarDecl>(ds->getSingleDecl())) {
        out["kind"] = "varDecl";
        out["name"] = vd->getNameAsString();
        out["type"] = serializeType(vd->getType());
        if (vd->hasInit()) {
          out["init"] = serializeExpr(ctx, vd->getInit());
        }
        return out;
      }
    }
  }
  if (const auto* rs = dyn_cast<ReturnStmt>(stmt)) {
    out["kind"] = "return";
    if (rs->getRetValue()) {
      out["expr"] = serializeExpr(ctx, rs->getRetValue());
    }
    return out;
  }
  if (const auto* ifs = dyn_cast<IfStmt>(stmt)) {
    out["kind"] = "if";
    out["cond"] = serializeExpr(ctx, ifs->getCond());
    out["thenBranch"] = serializeStmt(ctx, ifs->getThen());
    if (ifs->getElse()) {
      out["elseBranch"] = serializeStmt(ctx, ifs->getElse());
    }
    return out;
  }
  if (const auto* ws = dyn_cast<WhileStmt>(stmt)) {
    out["kind"] = "while";
    out["cond"] = serializeExpr(ctx, ws->getCond());
    out["body"] = serializeStmt(ctx, ws->getBody());
    return out;
  }
  if (const auto* fs = dyn_cast<ForStmt>(stmt)) {
    out["kind"] = "for";
    if (fs->getInit()) {
      out["forInit"] = serializeStmt(ctx, fs->getInit());
    }
    if (fs->getCond()) {
      out["cond"] = serializeExpr(ctx, fs->getCond());
    }
    if (fs->getInc()) {
      out["forStep"] = serializeExpr(ctx, fs->getInc());
    }
    out["body"] = serializeStmt(ctx, fs->getBody());
    return out;
  }
  if (isa<BreakStmt>(stmt)) {
    out["kind"] = "break";
    return out;
  }
  if (isa<ContinueStmt>(stmt)) {
    out["kind"] = "continue";
    return out;
  }
  if (const auto* e = dyn_cast<Expr>(stmt)) {
    out["kind"] = "expr";
    out["expr"] = serializeExpr(ctx, e);
    return out;
  }

  out["kind"] = "unsupported";
  out["nodeKind"] = stmt->getStmtClassName();
  out["reason"] = std::string("Statement node not lowered in v1.0: ") + stmt->getStmtClassName();
  return out;
}

static llvm::json::Value serializeDecl(const ASTContext& ctx, const Decl* decl) {
  const SourceManager& sm = ctx.getSourceManager();
  if (decl->getLocation().isInvalid() || sm.isInSystemHeader(decl->getLocation())) {
    return nullptr;
  }

  llvm::json::Object out;
  out["span"] = makeSpan(ctx, decl->getSourceRange());

  if (const auto* ns = dyn_cast<NamespaceDecl>(decl)) {
    out["kind"] = "namespace";
    out["name"] = ns->getNameAsString();
    llvm::json::Array nested;
    for (const Decl* child : ns->decls()) {
      llvm::json::Value v = serializeDecl(ctx, child);
      if (v.kind() != llvm::json::Value::Null) nested.push_back(std::move(v));
    }
    out["declarations"] = std::move(nested);
    return out;
  }
  if (const auto* fd = dyn_cast<FunctionDecl>(decl)) {
    out["kind"] = "function";
    out["name"] = fd->getNameAsString();
    out["returnType"] = serializeType(fd->getReturnType());
    out["isStatic"] = fd->getStorageClass() == SC_Static;
    if (const auto* md = dyn_cast<CXXMethodDecl>(fd)) {
      out["isConstMethod"] = md->isConst();
      out["isVirtual"] = md->isVirtual();
    }
    llvm::json::Array params;
    for (const ParmVarDecl* p : fd->parameters()) {
      llvm::json::Object po;
      po["name"] = p->getNameAsString().empty() ? "arg" : p->getNameAsString();
      po["type"] = serializeType(p->getType());
      po["span"] = makeSpan(ctx, p->getSourceRange());
      params.push_back(std::move(po));
    }
    out["params"] = std::move(params);
    if (fd->hasBody()) {
      out["body"] = serializeStmt(ctx, fd->getBody());
    }
    return out;
  }
  if (const auto* rd = dyn_cast<CXXRecordDecl>(decl)) {
    if (!rd->isCompleteDefinition()) return nullptr;
    out["kind"] = "record";
    out["name"] = rd->getNameAsString();
    out["isClass"] = rd->isClass();
    llvm::json::Array fields;
    for (const FieldDecl* f : rd->fields()) {
      llvm::json::Object fo;
      fo["name"] = f->getNameAsString();
      fo["type"] = serializeType(f->getType());
      fo["isPublic"] = f->getAccess() == AS_public;
      fo["isConst"] = f->getType().isConstQualified();
      fo["span"] = makeSpan(ctx, f->getSourceRange());
      fields.push_back(std::move(fo));
    }
    out["fields"] = std::move(fields);
    llvm::json::Array methods;
    for (const CXXMethodDecl* m : rd->methods()) {
      if (m->isImplicit()) continue;
      llvm::json::Value mv = serializeDecl(ctx, m);
      if (mv.kind() != llvm::json::Value::Null) methods.push_back(std::move(mv));
    }
    out["methods"] = std::move(methods);
    return out;
  }
  if (const auto* ed = dyn_cast<EnumDecl>(decl)) {
    out["kind"] = "enum";
    out["name"] = ed->getNameAsString();
    llvm::json::Array variants;
    for (const EnumConstantDecl* ec : ed->enumerators()) {
      llvm::json::Object vo;
      vo["name"] = ec->getNameAsString();
      vo["value"] = ec->getInitVal().getSExtValue();
      variants.push_back(std::move(vo));
    }
    out["variants"] = std::move(variants);
    return out;
  }
  if (const auto* vd = dyn_cast<VarDecl>(decl)) {
    if (vd->isLocalVarDeclOrParm()) return nullptr;
    out["kind"] = "globalVar";
    out["name"] = vd->getNameAsString();
    out["varType"] = serializeType(vd->getType());
    if (vd->hasInit()) out["init"] = serializeExpr(ctx, vd->getInit());
    return out;
  }

  out["kind"] = "unsupported";
  out["nodeKind"] = decl->getDeclKindName();
  out["reason"] = std::string("Declaration node not lowered in v1.0: ") + decl->getDeclKindName();
  return out;
}

class ExtractConsumer : public ASTConsumer {
public:
  ExtractConsumer(std::string file, llvm::json::Array& tus)
      : sourceFile_(std::move(file)), tus_(tus) {}

  void HandleTranslationUnit(ASTContext& ctx) override {
    llvm::json::Array decls;
    for (const Decl* d : ctx.getTranslationUnitDecl()->decls()) {
      llvm::json::Value v = serializeDecl(ctx, d);
      if (v.kind() != llvm::json::Value::Null) {
        decls.push_back(std::move(v));
      }
    }
    llvm::json::Object tu;
    tu["sourceFile"] = sourceFile_;
    tu["declarations"] = std::move(decls);
    tus_.push_back(std::move(tu));
  }

private:
  std::string sourceFile_;
  llvm::json::Array& tus_;
};

class ExtractAction : public ASTFrontendAction {
public:
  explicit ExtractAction(llvm::json::Array& tus) : tus_(tus) {}
  std::unique_ptr<ASTConsumer> CreateASTConsumer(CompilerInstance&, StringRef file) override {
    return std::make_unique<ExtractConsumer>(file.str(), tus_);
  }

private:
  llvm::json::Array& tus_;
};

class ExtractFactory : public FrontendActionFactory {
public:
  explicit ExtractFactory(llvm::json::Array& tus) : tus_(tus) {}
  std::unique_ptr<FrontendAction> create() override {
    return std::make_unique<ExtractAction>(tus_);
  }

private:
  llvm::json::Array& tus_;
};

int main(int argc, const char** argv) {
  auto expectedParser = CommonOptionsParser::create(argc, argv, BridgeCategory);
  if (!expectedParser) {
    llvm::errs() << expectedParser.takeError();
    return 1;
  }

  CommonOptionsParser& parser = expectedParser.get();
  ClangTool tool(parser.getCompilations(), parser.getSourcePathList());

  llvm::json::Array translationUnits;
  ExtractFactory factory(translationUnits);
  int exitCode = tool.run(&factory);

  llvm::json::Object root;
  root["schemaVersion"] = "1.0";
  root["producer"] = "cpp2rust-clang-bridge/0.1.0";
  root["targetTriple"] = LLVM_DEFAULT_TARGET_TRIPLE;
  root["workingDirectory"] = ".";
  llvm::json::Array args;
  for (int i = 1; i < argc; ++i) args.push_back(argv[i]);
  root["arguments"] = std::move(args);
  root["translationUnits"] = std::move(translationUnits);
  llvm::json::Array diags;
  if (exitCode != 0) {
    llvm::json::Object d;
    d["severity"] = "error";
    d["code"] = "CLANG001";
    d["message"] = "Clang frontend reported errors while parsing one or more translation units.";
    diags.push_back(std::move(d));
  }
  root["diagnostics"] = std::move(diags);

  llvm::outs() << llvm::formatv("{0:2}\n", llvm::json::Value(std::move(root)));
  return exitCode;
}
